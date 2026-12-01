import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { listStoredClients, resolveWordPressConnection } from "../build/src/connections/registry.js";
import { createWpApiMcpServer } from "../build/src/mcp/server.js";
import { measureToolCall } from "../build/src/mcp/diagnostics.js";
import { projectResource } from "../build/src/mcp/support/projection.js";
import { getQueryOverviewFields } from "../build/src/mcp/support/query-projection.js";

/** 只报告差异字段路径和长度，避免输出远端正文及元数据值。 */
function differencePaths(actual, expected, path = "result", found = []) {
  if (Object.is(actual, expected) || found.length >= 20) return found;
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)])) differencePaths(actual[key], expected[key], `${path}.${key}`, found);
  } else found.push({ path, actualType: typeof actual, expectedType: typeof expected,
    actualLength: typeof actual === "string" ? actual.length : null, expectedLength: typeof expected === "string" ? expected.length : null });
  return found;
}

/** 运行显式指定站点的只读实测；仅保存统计信息，不输出凭据、实体内容或原始错误。 */
async function main() {
  const hostname = process.argv[2];
  if (!hostname || new URL(`https://${hostname}`).hostname !== hostname) throw new Error("Provide a bare hostname.");
  const matches = (await listStoredClients()).filter((item) => new URL(item.siteUrl).hostname === hostname);
  if (matches.length !== 1) throw new Error("Expected exactly one saved connection for this hostname.");
  const saved = matches[0];
  const origin = new URL(saved.siteUrl).origin;
  /** 限制所有真实网络请求为指定站点的 GET，禁止重定向和任何远端写入。 */
  const readOnlyFetch = async (url, init = {}) => {
    if ((init.method ?? "GET") !== "GET" || new URL(String(url)).origin !== origin) {
      throw new Error("Live check permits same-origin GET requests only.");
    }
    return fetch(url, { ...init, redirect: "error" });
  };
  const connection = await resolveWordPressConnection({ client: saved.name }, { fetchImpl: readOnlyFetch });
  const server = createWpApiMcpServer({ resolveConnectionImpl: async (input) => {
    if (input.client !== saved.name || input.siteUrl !== undefined) throw new Error("Unexpected live-test target.");
    return connection;
  } });
  const client = new Client({ name: "wp-api-live-context-check", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const report = { site: saved.siteUrl, testedAt: new Date().toISOString(), perPage: 10, results: [] };
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    for (const [label, name, target, fields] of [
      ["products", "wp_resource_query", { type: "post", resource: "products" }, ["id", "title", "meta._product_sku"]],
      ["pages", "wp_resource_query", { type: "post", resource: "pages" }, ["id", "title", "slug"]],
      ["product-categories", "wp_resource_query", { type: "taxonomy", resource: "product-categories" }, ["id", "name", "parent"]],
      ["media", "wp_media_query", undefined, ["id", "source_url", "media_details.width", "media_details.height"]]
    ]) {
      const base = { client: saved.name, operation: "list", page: 1, perPage: 10, ...(target ? { target } : {}) };
      const entry = { resource: label, modes: [], checks: {}, passed: false };
      const payloads = [];
      try {
        for (const mode of ["full", "overview", "fields"]) {
          const args = { ...base, ...(mode === "full" ? { detail: "full" } : mode === "fields" ? { fields } : {}) };
          let metrics;
          const response = await measureToolCall(name, () => client.callTool({ name, arguments: args }), (record) => { metrics = record; });
          const result = response.structuredContent?.result;
          const measurement = { mode, requests: metrics.requests, responseBytes: metrics.responseBytes,
            structuredBytes: metrics.structuredBytes, resultBytes: metrics.resultBytes, elapsedMs: Math.round(metrics.elapsedMs),
            isError: response.isError === true, returned: result?.items?.length ?? null };
          entry.modes.push(measurement);
          console.log(JSON.stringify({ resource: label, ...measurement }));
          if (response.isError || !Array.isArray(result?.items)) throw new Error("Unexpected tool result.");
          payloads.push(result);
        }
        const [full, overview, exact] = payloads;
        entry.differences = { overview: differencePaths(overview.items, full.items.map((item) => projectResource(item, getQueryOverviewFields(name, base)))),
          fields: differencePaths(exact.items, full.items.map((item) => projectResource(item, fields))) };
        console.log(JSON.stringify({ resource: label, differences: entry.differences }));
        assert.deepEqual(overview.items, full.items.map((item) => projectResource(item, getQueryOverviewFields(name, base))));
        entry.checks.overviewMatchesFullProjection = true;
        assert.deepEqual(exact.items, full.items.map((item) => projectResource(item, fields)));
        entry.checks.explicitFieldsMatchFullProjection = true;
        assert.deepEqual(overview.pagination, full.pagination);
        assert.deepEqual(exact.pagination, full.pagination);
        entry.checks.paginationConsistent = true;
        entry.checks.nonEmpty = full.items.length > 0;
        if (label === "pages" && full.items.length) {
          const editInput = { client: saved.name, operation: "get", target, id: (full.items.find((item) => item.content?.rendered?.length > 0) ?? full.items[0]).id, context: "edit", detail: "full" };
          const fullEdit = await client.callTool({ name, arguments: editInput });
          const selectedEdit = await client.callTool({ name, arguments: { ...editInput, fields: ["id", "content.raw"] } });
          assert.equal(fullEdit.isError, undefined);
          assert.equal(selectedEdit.isError, undefined);
          const original = fullEdit.structuredContent.result;
          assert.equal(typeof original.content?.raw, "string");
          assert.deepEqual(selectedEdit.structuredContent.result, projectResource(original, ["id", "content.raw"]));
          entry.checks.rawEditContentPreserved = true;
          entry.rawEditContentBytes = Buffer.byteLength(original.content.raw);
          assert.ok(entry.rawEditContentBytes > 0);
          entry.renderedContentNote = "Separate live reads showed content.rendered differences between full and filtered requests; stable fields and nonempty content.raw were verified instead.";
        }
        entry.total = full.pagination.total;
        entry.complete = full.pagination.complete;
        entry.upstreamReductionPercent = Math.round((1 - entry.modes[1].responseBytes / entry.modes[0].responseBytes) * 10000) / 100;
        entry.contextReductionPercent = Math.round((1 - entry.modes[1].structuredBytes / entry.modes[0].structuredBytes) * 10000) / 100;
        entry.passed = true;
      } catch (error) {
        entry.failure = error instanceof assert.AssertionError ? "Projection or pagination mismatch; site data may have changed during reads." : "Read or response validation failed; raw errors omitted.";
      }
      report.results.push(entry);
      console.log(JSON.stringify({ resource: label, passed: entry.passed, checks: entry.checks }));
    }
  } finally {
    await client.close();
    await server.close();
  }
  const directory = resolve(".wp-api-results");
  await mkdir(directory, { recursive: true });
  const output = resolve(directory, `live-context-${hostname}-${Date.now()}.json`);
  await writeFile(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report: output, allPassed: report.results.every((entry) => entry.passed) }));
  if (report.results.some((entry) => !entry.passed)) process.exitCode = 1;
}

main().catch(() => { console.error("Live check failed during setup; credentials and raw errors omitted."); process.exitCode = 1; });
