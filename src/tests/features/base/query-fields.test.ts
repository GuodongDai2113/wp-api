import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queryResource, listResource, getResource } from "../../../features/base/resources/service.js";
import { queryMedia, listMedia, getMedia } from "../../../features/base/media/service.js";
import { WordPressClient } from "../../../core/index.js";
import { createDiagnosticFetch } from "../../../mcp/diagnostic-fetch.js";
import { measureToolCall, type ToolDiagnostic } from "../../../mcp/diagnostics.js";
import { executeWpApiTool, type WpApiToolInput, type WpApiToolName } from "../../../mcp/index.js";
import { toToolResult } from "../../../mcp/result-presenter.js";
import { projectResource } from "../../../features/support/projection.js";
import { mockClient, jsonResponse } from "../helpers.js";

test("Resource and media requests preserve edit context and filter locally when needed", async () => {
  const data = { id: 9, content: { raw: "Raw text", rendered: "Rendered" }, meta: { sku: null, extra: "Large field" } };
  const mock = mockClient(() => jsonResponse(data));
  const fields = ["content.raw", "meta.sku", "missing", "meta.sku"];
  const resource = await queryResource(mock.client, {
    operation: "get",
    target: { type: "post", resource: "posts" },
    id: 9,
    context: "edit",
    fields,
  });
  const media = await queryMedia(mock.client, { operation: "get", mediaId: 9, context: "edit", fields });
  for (const result of [resource, media])
    assert.deepEqual(result, { content: { raw: "Raw text" }, meta: { sku: null } });
  for (const request of mock.requests) {
    assert.equal(request.url.searchParams.get("_fields"), "content,meta,missing");
    assert.equal(request.url.searchParams.get("context"), "edit");
  }
  assert.equal(data.meta.extra, "Large field");
});

test("Direct service calls reject invalid fields before sending requests", async () => {
  const mock = mockClient(() => {
    throw new Error("Unexpected remote request");
  });
  for (const fields of [[], ["meta.__proto__.x"], ["meta.constructor"], ["items.0.id"]]) {
    await assert.rejects(listResource(mock.client, { target: { type: "post", resource: "posts" }, fields }), /fields/);
    await assert.rejects(
      getResource(mock.client, { target: { type: "post", resource: "posts" }, id: 1, fields }),
      /fields/,
    );
    await assert.rejects(listMedia(mock.client, { fields }), /fields/);
    await assert.rejects(getMedia(mock.client, { mediaId: 1, fields }), /fields/);
  }
  await assert.rejects(
    queryResource(mock.client, { operation: "count", target: { type: "post", resource: "posts" }, fields: ["id"] }),
    /fields/,
  );
  await assert.rejects(
    listResource(mock.client, { target: { type: "post", resource: "posts" }, exportOnly: true, fields: ["id"] }),
    /fields/,
  );
  assert.equal(mock.requests.length, 0);
});

test("Compact previews preserve full exports and pagination", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-query-fields-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const outputFile = join(directory, "export.json");
  const mock = mockClient((request) => {
    const id = request.url.searchParams.get("page") === "2" ? 2 : 1;
    return jsonResponse(
      [{ id, title: { raw: "Title" }, content: { raw: "Full body" }, meta: { custom: "Full metadata" } }],
      200,
      [2, 2],
    );
  });
  const result = await listResource(mock.client, {
    target: { type: "post", resource: "posts" },
    fields: ["id"],
    outputFile,
  });
  assert.ok("items" in result);
  assert.deepEqual(result.items, [{ id: 1 }]);
  assert.equal(mock.requests[0].url.searchParams.get("_fields"), "id");
  assert.equal(mock.requests.length, 3);
  for (const request of mock.requests.slice(1)) {
    assert.equal(request.url.searchParams.has("_fields"), false);
    assert.equal(request.url.searchParams.get("context"), "edit");
  }
  const exported = JSON.parse(await readFile(outputFile, "utf8"));
  assert.deepEqual(
    exported.map((item: { id: number }) => item.id),
    [1, 2],
  );
  for (const item of exported) {
    assert.equal(item.data.content, "Full body");
    assert.deepEqual(item.data.meta, { custom: "Full metadata" });
  }
});

test("Default overviews reduce payloads while retaining every item and key field", async (t) => {
  const rows = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    title: { rendered: "Post" },
    name: "Category",
    parent: 0,
    count: 12,
    taxonomy: "category",
    status: "publish",
    link: "https://example.test/item",
    source_url: "https://example.test/image.webp",
    alt_text: "Post image",
    categories: [3],
    content: { rendered: "Body".repeat(2000) },
    meta: { custom: "Custom metadata".repeat(1000) },
    media_details: { width: 1200, height: 800, sizes: { large: { source_url: "Derived URL".repeat(1000) } } },
  }));
  for (const [toolName, target] of [
    ["wp_resource_query", { type: "post", resource: "posts" }],
    ["wp_resource_query", { type: "taxonomy", resource: "categories" }],
    ["wp_media_query", undefined],
  ] as const) {
    const requests: URL[] = [];
    const client = new WordPressClient({
      baseUrl: "https://example.test",
      fetchImplementation: createDiagnosticFetch(async (url) => {
        const parsed = new URL(String(url));
        requests.push(parsed);
        const fields = parsed.searchParams.get("_fields")?.split(",");
        return jsonResponse(
          rows.map((row) => projectResource(row, fields)),
          200,
          [20, 1],
        );
      }),
    });
    const context = { resolveClientImpl: async () => client };
    const reports: ToolDiagnostic[] = [];
    /** 经过真实路由和交付层执行一次读取，并收集不含业务正文的字节诊断。 */
    async function run(input: WpApiToolInput, name: WpApiToolName = toolName) {
      return measureToolCall(
        name,
        async () =>
          toToolResult(
            name,
            await executeWpApiTool(name, input, context),
            context,
            undefined,
            input.detail === "full" ? "full" : "overview",
            input,
          ),
        (report) => reports.push(report),
      );
    }
    const input = { client: "test", operation: "list", target };
    const full = await run({ ...input, detail: "full" });
    const overview = await run(input);
    const data = overview.structuredContent.result as {
      items: Record<string, unknown>[];
      pagination: { complete: boolean };
    };
    assert.equal(data.items.length, 20);
    assert.equal(data.pagination.complete, true);
    assert.equal(reports[0].requests, 1);
    assert.equal(reports[1].requests, 1);
    assert.equal(requests[0].searchParams.has("_fields"), false);
    assert.ok(requests[1].searchParams.has("_fields"));
    assert.ok(reports[1].responseBytes < reports[0].responseBytes * (toolName === "wp_media_query" ? 0.5 : 0.1));
    assert.ok(reports[1].structuredBytes < reports[0].structuredBytes * 0.1);
    assert.equal("meta" in data.items[0], false);
    if (toolName === "wp_media_query") assert.deepEqual(data.items[0].media_details, { width: 1200, height: 800 });
    else if (target?.type === "taxonomy") assert.equal(data.items[0].count, 12);
    else assert.deepEqual(data.items[0].categories, [3]);
    assert.deepEqual((full.structuredContent.result as { items: unknown }).items, rows);
    t.diagnostic(
      `${toolName}/${target?.type ?? "media"}: upstream ${reports[0].responseBytes} -> ${reports[1].responseBytes}; structured ${reports[0].structuredBytes} -> ${reports[1].structuredBytes}`,
    );
    const exact = await run({ ...input, fields: ["id", "meta.custom"] });
    assert.deepEqual((exact.structuredContent.result as { items: unknown[] }).items[0], { id: 1, meta: rows[0].meta });
    assert.equal(requests[2].searchParams.get("_fields"), "id,meta");
  }
});

test("Detail queries without explicit fields fetch complete records", async () => {
  const mock = mockClient(() => jsonResponse({ id: 1, meta: { custom: "Custom value" } }));
  const context = { resolveClientImpl: async () => mock.client };
  await executeWpApiTool(
    "wp_resource_query",
    { client: "test", operation: "get", id: 1, target: { type: "post", resource: "posts" } },
    context,
  );
  await executeWpApiTool("wp_media_query", { client: "test", operation: "get", mediaId: 1 }, context);
  for (const request of mock.requests) assert.equal(request.url.searchParams.has("_fields"), false);
});

test("Top-level field filtering preserves media dimensions and nested metadata", async () => {
  const mock = mockClient((request) => {
    const source: Record<string, unknown> = {
      id: 1,
      media_details: { width: 800, height: 600, sizes: { large: "Large object" } },
      meta: { sku: "A", extra: "B" },
    };
    const requested = request.url.searchParams.get("_fields")?.split(",") ?? Object.keys(source);
    return jsonResponse(Object.fromEntries(Object.entries(source).filter(([key]) => requested.includes(key))));
  });
  const result = await getMedia(mock.client, {
    mediaId: 1,
    fields: ["media_details.width", "media_details.height", "meta.sku"],
  });
  assert.deepEqual(result, { media_details: { width: 800, height: 600 }, meta: { sku: "A" } });
  assert.equal(mock.requests[0].url.searchParams.get("_fields"), "media_details,meta");
});
