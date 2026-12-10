import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";
import { toToolResult } from "../../../mcp/result-presenter.js";
import { executeWpApiTool } from "../../../mcp/router.js";
import { jsonResponse, mockClient } from "../helpers.js";

test("完整输出直接交付大正文，概览保留全部条目和失败状态", async () => {
  const data = { total: 150, failed: 1, items: Array.from({ length: 150 }, (_, id) => ({
    id, success: id !== 149, content: "正文".repeat(5000), error: id === 149 ? { message: "失败".repeat(1000) } : null
  })) };
  const full = await toToolResult("wp_resource_update", data, {}, undefined, "full");
  assert.deepEqual(full.structuredContent.result, data);
  assert.ok("isError" in full && full.isError);
  const overview = await toToolResult("wp_resource_update", data, {}, undefined, "overview");
  const result = overview.structuredContent.result as typeof data;
  assert.equal(result.items.length, 150);
  assert.equal("content" in result.items[0], false);
  assert.deepEqual(result.items[149].error, data.items[149].error);
  assert.ok("isError" in overview && overview.isError);
});

test("MCP 全部工具公开两种模式，REST 完整结果和目录不受字节或条数截断", async (t) => {
  const data = { namespaces: ["wp/v2"], routes: Object.fromEntries(Array.from({ length: 150 }, (_, index) => [
    `/wp/v2/type-${index}`, { namespace: "wp/v2", methods: ["GET"], description: "定义".repeat(100) }
  ])) };
  const server = createWpApiMcpServer({ fetchImpl: async () => jsonResponse(data) });
  const client = new Client({ name: "output-mode-test", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const tools = (await client.listTools()).tools;
  assert.equal(tools.some((tool) => tool.name === "wp_result_read"), false);
  assert.equal(tools.some((tool) => tool.name === "wp_api_route"), false);
  const routeTool = tools.find((tool) => tool.name === "wp_route_query");
  assert.ok(routeTool?.inputSchema.properties?.client);
  assert.equal(routeTool?.inputSchema.properties?.refresh, undefined);
  const removed = await client.callTool({ name: "wp_result_read", arguments: {} });
  assert.equal(removed.isError, true);
  for (const tool of tools) {
    assert.deepEqual((tool.inputSchema.properties?.detail as { enum: string[] }).enum, ["overview", "full"]);
  }
  const full = await client.callTool({ name: "wp_route_query", arguments: { domain: "example.test", detail: "full" } });
  assert.equal(full.isError, undefined);
  assert.deepEqual((full.structuredContent as { result: { schema: unknown } }).result.schema, data);
  const directory = await client.callTool({ name: "wp_route_query", arguments: { domain: "example.test", section: "routes", limit: 150 } });
  assert.equal(directory.isError, undefined);
  assert.equal((directory.structuredContent as { result: { schema: { routes: unknown[] } } }).result.schema.routes.length, 150);
  const schemas = await client.callTool({ name: "wp_schema_query", arguments: { detail: "full" } });
  assert.equal(schemas.isError, undefined);
  assert.ok((schemas.structuredContent as { result: { schemas: Record<string, unknown>[] } }).result.schemas.every((schema) => "writeShape" in schema));
});



test("概览只省略领域实体字段，保留错误详情及嵌套业务字段", async () => {
  const data = { items: [{ id: 1, content: "正文", custom: { content: "业务值", meta: { key: 1 } },
    error: { content: "恢复信息", settings: { retry: false } } }] };
  const result = (await toToolResult("wp_resource_query", data, {})).structuredContent.result as typeof data;
  assert.equal("content" in result.items[0], false);
  assert.deepEqual(result.items[0].custom, data.items[0].custom);
  assert.deepEqual(result.items[0].error, data.items[0].error);
  assert.deepEqual((await toToolResult("wp_elementor_kit_query", { settings: { content: "目标值" } }, {})).structuredContent.result,
    { settings: { content: "目标值" } });
  const media = (await toToolResult("wp_media_update", { total: 1, items: [{ success: true, result: {
    id: 2, caption: "说明", source_url: "image.webp", media_details: { width: 300, height: 200 }
  } }] }, {})).structuredContent.result as { items: { result: Record<string, unknown> }[] };
  assert.equal("caption" in media.items[0].result, false);
  assert.deepEqual(media.items[0].result.media_details, { width: 300, height: 200 });
});

test("精确字段覆盖两种详情模式且不会改变源对象", async () => {
  const data = { id: 7, content: { raw: "原文", rendered: "渲染值" }, meta: { _product_sku: "A", other: "B" } };
  for (const detail of ["overview", "full"] as const) {
    const result = await toToolResult("wp_resource_query", data, {}, undefined, detail,
      { operation: "get", fields: ["id", "content.raw", "meta._product_sku"] });
    assert.deepEqual(result.structuredContent.result, { id: 7, content: { raw: "原文" }, meta: { _product_sku: "A" } });
  }
  assert.equal(data.meta.other, "B");
  assert.equal(data.content.rendered, "渲染值");
});

test("分页完整性区分最后一页、全部记录和空结果", async () => {
  for (const tool of ["wp_resource_query", "wp_media_query"] as const) {
    for (const [page, total, totalPages, count, complete, nextPage] of [
      [1, 3, 2, 2, false, 2], [2, 3, 2, 1, false, null], [1, 2, 1, 2, true, null], [1, 0, 0, 0, true, null]
    ] as const) {
      const result = await toToolResult(tool, { items: Array.from({ length: count }, (_, id) => ({ id })),
        pagination: { total, totalPages } }, {}, undefined, "overview", { operation: "list", page, fields: ["id"] });
      assert.deepEqual((result.structuredContent.result as { pagination: unknown }).pagination,
        { total, totalPages, page, returned: count, complete, nextPage, hasMore: nextPage !== null });
    }
  }
});

test("MCP 实际调用保留请求的 meta，非法字段在远端请求前拒绝", async (t) => {
  const mock = mockClient(() => jsonResponse([{ id: 7, meta: { _product_sku: "A", other: "B" }, content: "大正文" }], 200, [1, 1]));
  const server = createWpApiMcpServer({ resolveClientImpl: async () => mock.client });
  const client = new Client({ name: "projection-test", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  for (const name of ["wp_resource_query", "wp_media_query"]) {
    const args = { client: "test", operation: "list", fields: ["id", "meta._product_sku"],
      ...(name === "wp_resource_query" ? { target: { type: "post", resource: "products" } } : {}) };
    const response = await client.callTool({ name, arguments: args });
    assert.equal(response.isError, undefined);
    assert.equal(mock.requests.at(-1)?.url.searchParams.get("_fields"), "id,meta");
    assert.deepEqual((response.structuredContent as { result: { items: unknown[] } }).result.items,
      [{ id: 7, meta: { _product_sku: "A" } }]);
    const before = mock.requests.length;
    const invalid = await client.callTool({ name, arguments: { ...args, fields: ["meta.__proto__.key"] } });
    assert.equal(invalid.isError, true);
    assert.equal(mock.requests.length, before);
  }
  await assert.rejects(executeWpApiTool("wp_resource_query", { operation: "count", fields: ["id"] }), /fields requires/);
  await assert.rejects(executeWpApiTool("wp_resource_query", { operation: "list", exportOnly: true, fields: ["id"] }), /fields requires/);
});


test("实体中的包装同名字段不会绕过精确筛选或触发递归删减", async () => {
  const entity = { items: [{ content: "自定义条目" }], result: { content: "业务结果" },
    previous: { meta: { key: "旧业务值" } }, content: "正文", meta: { sku: "A" } };
  for (const operation of ["get", "list"]) {
    const data = operation === "get" ? entity : { items: [entity], pagination: { total: 1, totalPages: 1 } };
    for (const tool of ["wp_resource_query", "wp_media_query"] as const) {
      const selected = await toToolResult(tool, data, {}, undefined, "overview", { operation, fields: ["result", "previous", "items"] });
      const result = selected.structuredContent.result as Record<string, unknown>;
      assert.deepEqual(operation === "get" ? result : (result.items as unknown[])[0],
        { items: entity.items, result: entity.result, previous: entity.previous });
    }
    const overview = await toToolResult("wp_resource_query", data, {}, undefined, "overview", operation === "get" ? { operation } : {});
    const result = overview.structuredContent.result as Record<string, unknown>;
    const item = (operation === "get" ? result : (result.items as Record<string, unknown>[])[0]);
    assert.equal("content" in item, false);
    assert.deepEqual(item.result, entity.result);
    assert.deepEqual(item.previous, entity.previous);
    assert.deepEqual(item.items, entity.items);
  }
});
