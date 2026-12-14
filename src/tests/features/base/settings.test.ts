import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { querySettings, updateSettings } from "../../../features/base/settings/index.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";
import { isToolEnabled, validateExtensions } from "../../../mcp/extensions.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

// 验证设置请求保留子目录、使用原生方法并直接返回服务器规范化后的值。
test("Native settings requests preserve all JSON values in partial updates", async () => {
  const stored = { title: "Server title", posts_per_page: 10, custom: { enabled: false } };
  const mock = mockClient(() => jsonResponse(stored));
  assert.deepEqual(await querySettings(mock.client), stored);
  const data = { description: "", use_smilies: false, site_logo: 0, custom: { list: [], value: null } };
  assert.deepEqual(await updateSettings(mock.client, { data }), stored);
  assert.deepEqual(requestBody(mock.requests[1]), data);
  assert.deepEqual(
    mock.requests.map(({ init }) => init.method),
    ["GET", "POST"],
  );
  for (const request of mock.requests) {
    assert.equal(request.url.pathname, "/site/wp-json/wp/v2/settings");
    assert.equal(request.url.search, "");
  }
});

// 验证非法请求在发送前被拒绝，权限错误不会被转换成成功结果。
test("Settings reject empty and non-object updates and preserve permission errors", async () => {
  const mock = mockClient(() =>
    jsonResponse({ code: "rest_forbidden", message: "Permission denied", data: { status: 403 } }, 403),
  );
  for (const data of [undefined, null, [], "title", {}]) {
    await assert.rejects(
      updateSettings(mock.client, { data: data as unknown as Record<string, unknown> }),
      /non-empty data object/,
    );
  }
  assert.equal(mock.requests.length, 0);
  await assert.rejects(querySettings(mock.client), /Permission denied/);
  await assert.rejects(updateSettings(mock.client, { data: { title: "Test" } }), /Permission denied/);
  assert.equal(mock.requests.length, 2);
});

// 经 MCP 协议验证注册、连接选择、参数校验、读写路由及工具分组。
test("MCP settings remain available with extensions disabled", async (t) => {
  validateExtensions([]);
  assert.equal(isToolEnabled("wp_settings_query", []), true);
  assert.equal(isToolEnabled("wp_settings_update", []), true);
  assert.equal(isToolEnabled("wp_settings_query", undefined), true);
  const mock = mockClient(() => jsonResponse({ title: "Saved", custom: false }));
  const server = createWpApiMcpServer({
    /** 关闭拓展工具，所有基础工具仍可调用。 */
    extensions: [],
    /** 使用隔离的客户端，并验证连接选择参数经过路由传递。 */
    resolveClientImpl: async (input) => {
      assert.equal(input.client, "test");
      return mock.client;
    },
  });
  const client = new Client({ name: "settings-test", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(
    tools
      .filter(({ name }) => name.startsWith("wp_settings_"))
      .map(({ name }) => name)
      .sort(),
    ["wp_settings_query", "wp_settings_update"],
  );
  assert.equal(tools.find(({ name }) => name === "wp_settings_query")?.annotations?.readOnlyHint, true);
  assert.equal(tools.find(({ name }) => name === "wp_settings_update")?.annotations?.destructiveHint, true);
  for (const name of ["wp_settings_query", "wp_settings_update"]) {
    const result = await client.callTool({
      name,
      arguments: { client: "test", ...(name.endsWith("update") ? { data: { title: "Submitted title" } } : {}) },
    });
    assert.notEqual(result.isError, true);
    assert.deepEqual(result.structuredContent, { result: { title: "Saved", custom: false } });
  }
  const invalid = await client.callTool({ name: "wp_settings_update", arguments: { client: "test", data: {} } });
  assert.equal(invalid.isError, true);
  assert.equal(mock.requests.length, 2);
});
