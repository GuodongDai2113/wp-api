import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { indexTools, tools } from "../../mcp/registry/index.js";
import { executeWpApiTool, type WpApiToolContext } from "../../mcp/index.js";
import { measureToolCall, recordDiagnostic, type ToolDiagnostic } from "../../mcp/diagnostics.js";
import { toToolResult } from "../../mcp/result-presenter.js";
import { mockClient, jsonResponse } from "../features/helpers.js";

test("Feature code stays independent of the MCP protocol", async () => {
  const root = fileURLToPath(new URL("../../../../src/features/", import.meta.url));
  for (const file of await readdir(root, { recursive: true })) {
    if (!file.endsWith(".ts")) continue;
    const source = await readFile(join(root, file), "utf8");
    for (const dependency of ts.preProcessFile(source).importedFiles) {
      assert.doesNotMatch(dependency.fileName, /(^|\/)mcp\/|^@modelcontextprotocol\//, file);
    }
  }
});

test("The registry rejects duplicate definitions and exposes only package queries", () => {
  const query = tools.get("wp_packages_query");
  assert.ok(query);
  assert.equal(tools.has("wp_packages_install"), false);
  assert.throws(() => indexTools([query, query]), /Duplicate MCP tool: wp_packages_query/);
});

test("Extension, path and connection checks precede stored account access", async () => {
  let connections = 0;
  const context: WpApiToolContext = {
    /** 关闭所有可选拓展。 */
    extensions: [],
    /** 若提前读取客户，记录违规并立即中止。 */
    resolveClientImpl: async () => {
      connections++;
      throw new Error("Unexpected connection");
    },
  };
  assert.throws(
    () => executeWpApiTool("wp_packages_query", {}, { ...context, extensions: ["packages"] }),
    /extensions/,
  );
  await assert.rejects(
    executeWpApiTool("wp_media_upload", { filePath: join(process.cwd(), "..") }, context),
    /outside the allowed/,
  );
  await assert.rejects(
    executeWpApiTool("wp_route_query", { domain: "example.test", client: "test" }, context),
    /not both/,
  );
  await assert.rejects(executeWpApiTool("wp_settings_update", { find: { text: "x" } }, context), /find requires/);
  assert.equal(connections, 0);
});

test("Search uses one connection and request and preserves its input", async () => {
  let connections = 0;
  const mock = mockClient(() => jsonResponse({ title: "Example site" }));
  const input = Object.freeze({ client: "test", find: { text: "Example" } });
  const result = await executeWpApiTool("wp_settings_query", input, {
    /** 每次解析均返回同一个离线客户。 */
    resolveClientImpl: async () => {
      connections++;
      return mock.client;
    },
  });
  assert.equal(connections, 1);
  assert.equal(mock.requests.length, 1);
  assert.match(JSON.stringify(result), /Example site/);
});

test("Partial failures and delivery errors retain completed write receipts", async () => {
  const data = {
    total: 2,
    failed: 1,
    items: [
      { id: 8, success: true },
      { id: 9, success: false },
    ],
  };
  const partial = await toToolResult("wp_media_update", data, {});
  assert.ok("isError" in partial && partial.isError);
  assert.deepEqual(partial.structuredContent.result, data);
  const failure = await toToolResult("wp_media_update", { ...data, invalid: 1n }, {});
  assert.ok("isError" in failure && failure.isError);
  assert.match(JSON.stringify(failure.structuredContent), /result_delivery_failed/);
  assert.match(JSON.stringify(failure.structuredContent), /"id":8/);
});

test("Concurrent diagnostics stay isolated and reporting failures preserve tool results", async () => {
  const records: ToolDiagnostic[] = [];
  const results = await Promise.all(
    [1, 2].map((n) =>
      measureToolCall(
        "wp_schema_query",
        async () => {
          await Promise.resolve();
          recordDiagnostic("requests", n);
          return "Response body";
        },
        (record) => {
          records.push(record);
          throw new Error("Reporting failed");
        },
      ),
    ),
  );
  assert.deepEqual(results, ["Response body", "Response body"]);
  assert.deepEqual(records.map((record) => record.requests).sort(), [1, 2]);
  assert.doesNotMatch(JSON.stringify(records), /Response body/);
});
