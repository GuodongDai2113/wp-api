import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { indexTools, tools } from "../../mcp/registry/index.js";
import { executeWpApiTool, type WpApiToolContext } from "../../mcp/router.js";
import { measureToolCall, recordDiagnostic, type ToolDiagnostic } from "../../mcp/diagnostics.js";
import { toToolResult } from "../../mcp/result-presenter.js";
import { mockClient, jsonResponse } from "../features/helpers.js";

test("领域源码不能反向依赖 MCP 协议层", async () => {
  const root = fileURLToPath(new URL("../../../../src/features/", import.meta.url));
  for (const file of await readdir(root, { recursive: true })) {
    if (!file.endsWith(".ts")) continue;
    const source = await readFile(join(root, file), "utf8");
    for (const dependency of ts.preProcessFile(source).importedFiles) {
      assert.doesNotMatch(dependency.fileName, /(^|\/)mcp\/|^@modelcontextprotocol\//, file);
    }
  }
});

test("注册中心拒绝重复定义，只提供软件包查询", () => {
  const query = tools.get("wp_packages_query");
  assert.ok(query);
  assert.equal(tools.has("wp_packages_install"), false);
  assert.throws(() => indexTools([query, query]), /Duplicate MCP tool: wp_packages_query/);
});

test("拓展、路径与连接参数检查在读取已保存客户前完成", async () => {
  let connections = 0;
  const context: WpApiToolContext = {
    /** 关闭所有可选拓展。 */
    extensions: [],
    /** 若提前读取客户，记录违规并立即中止。 */
    resolveClientImpl: async () => { connections++; throw new Error("不应连接"); }
  };
  assert.throws(() => executeWpApiTool("wp_packages_query", {}, { ...context, extensions: ["packages"] }), /extensions/);
  await assert.rejects(executeWpApiTool("wp_media_upload", { filePath: join(process.cwd(), "..") }, context), /outside the allowed/);
  await assert.rejects(executeWpApiTool("wp_route_query", { domain: "example.test", client: "test" }, context), /not both/);
  await assert.rejects(executeWpApiTool("wp_settings_update", { find: { text: "x" } }, context), /find requires/);
  assert.equal(connections, 0);
});

test("响应查找只建立一次连接并执行一次请求，保留输入对象", async () => {
  let connections = 0;
  const mock = mockClient(() => jsonResponse({ title: "示例站点" }));
  const input = Object.freeze({ client: "test", find: { text: "示例" } });
  const result = await executeWpApiTool("wp_settings_query", input, {
    /** 每次解析均返回同一个离线客户。 */
    resolveClientImpl: async () => { connections++; return mock.client; }
  });
  assert.equal(connections, 1);
  assert.equal(mock.requests.length, 1);
  assert.match(JSON.stringify(result), /示例站点/);
});

test("部分失败和交付异常均保留已完成的写入回执", async () => {
  const data = { total: 2, failed: 1, items: [{ id: 8, success: true }, { id: 9, success: false }] };
  const partial = await toToolResult("wp_media_update", data, {});
  assert.ok("isError" in partial && partial.isError);
  assert.deepEqual(partial.structuredContent.result, data);
  const failure = await toToolResult("wp_media_update", { ...data, invalid: 1n }, {});
  assert.ok("isError" in failure && failure.isError);
  assert.match(JSON.stringify(failure.structuredContent), /result_delivery_failed/);
  assert.match(JSON.stringify(failure.structuredContent), /"id":8/);
});

test("诊断并发隔离且接收器失败不会覆盖工具结果", async () => {
  const records: ToolDiagnostic[] = [];
  const results = await Promise.all([1, 2].map(n => measureToolCall("wp_schema_query", async () => {
    await Promise.resolve();
    recordDiagnostic("requests", n);
    return "业务正文";
  }, record => { records.push(record); throw new Error("统计输出失败"); })));
  assert.deepEqual(results, ["业务正文", "业务正文"]);
  assert.deepEqual(records.map(record => record.requests).sort(), [1, 2]);
  assert.doesNotMatch(JSON.stringify(records), /业务正文/);
});
