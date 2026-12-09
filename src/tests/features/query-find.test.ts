import test from "node:test";
import assert from "node:assert/strict";
import { findQueryText } from "../../mcp/support/query-find.js";
import { executeWpApiTool } from "../../mcp/router.js";
import { toToolResult } from "../../mcp/result-presenter.js";
import { mockClient, jsonResponse } from "./helpers.js";

test("字面查找保留中文、正则特殊字符、大小写及精确原文偏移", () => {
  const data = { "a/b~": "😀中文 A.B a.b", unrelated: "axb", empty: null };
  const result = findQueryText(data, { text: "a.b", context: 0 });
  assert.equal(result.total, 2);
  assert.deepEqual(result.matches, [
    { path: "/a~1b~0", start: 5, end: 8, snippetStart: 5, snippet: "A.B" },
    { path: "/a~1b~0", start: 9, end: 12, snippetStart: 9, snippet: "a.b" }
  ]);
  assert.equal(findQueryText(data, { text: "a.b", caseSensitive: true }).total, 1);
  assert.equal(findQueryText(data, { text: "中文" }).total, 1);
});

test("子树路径和命中分页保留完整计数，不匹配相似前缀或字段名", () => {
  const data = { items: [{ title: "x x x", titleExtra: "x" }], x: false };
  const result = findQueryText(data, { text: "x", paths: ["/items/0/title"], limit: 1, offset: 1 });
  assert.equal(result.total, 3);
  assert.equal(result.returned, 1);
  assert.equal(result.nextOffset, 2);
  assert.equal(result.matches[0].start, 2);
  assert.equal(findQueryText(data, { text: "x", paths: [""] }).total, 4);
  assert.equal(findQueryText(data, { text: "missing" }).total, 0);
  assert.equal(findQueryText(data, { text: "x", offset: 10 }).nextOffset, null);
});

test("路由在概览裁剪前搜索正文，交付保留命中与原始远端分页", async () => {
  const mock = mockClient(() => jsonResponse([{ id: 8, content: { rendered: "正文包含关键词" }, meta: { extra: "无关" } }], 200, [31, 2]));
  const context = { resolveConnectionImpl: async () => ({ client: mock.client, siteUrl: "https://example.test", chufanPassword: "" }) };
  const input = { client: "test", operation: "list", target: { type: "post", resource: "posts" }, find: { text: "关键词", context: 0 } };
  const data = await executeWpApiTool("wp_resource_query", input, context);
  const delivered = await toToolResult("wp_resource_query", data, context, undefined, "overview", input);
  assert.deepEqual(delivered.structuredContent.result, data);
  const result = data as ReturnType<typeof findQueryText>;
  assert.equal(result.scope, "current_response");
  assert.equal(result.total, 1);
  assert.equal(result.matches[0].path, "/items/0/content/rendered");
  assert.ok(result.pagination);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].url.searchParams.has("_fields"), false);
  assert.equal(JSON.stringify(result).includes("无关"), false);
  const selected = await executeWpApiTool("wp_resource_query", { ...input, fields: ["id"] }, context) as ReturnType<typeof findQueryText>;
  assert.equal(selected.total, 0);
});

test("非法查找及不支持的操作在连接前拒绝", async () => {
  const context = { resolveConnectionImpl: async () => { throw new Error("不应建立连接"); } };
  for (const find of [{ text: "" }, { text: "x", limit: 0 }, { text: "x", paths: ["/bad~2"] }, { text: "x", extra: true }]) {
    await assert.rejects(executeWpApiTool("wp_settings_query", { find }, context), (error: Error) => !error.message.includes("不应建立连接"));
  }
  await assert.rejects(executeWpApiTool("wp_settings_update", { find: { text: "x" } }, context), /find requires/);
  await assert.rejects(executeWpApiTool("wp_resource_query", { operation: "count", find: { text: "x" } }, context), /find requires/);
  await assert.rejects(executeWpApiTool("wp_resource_query", { exportOnly: true, find: { text: "x" } }, context), /find requires/);
});
