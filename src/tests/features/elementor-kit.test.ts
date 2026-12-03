import test from "node:test";
import assert from "node:assert/strict";
import { queryElementorKit, executeElementorTool } from "../../features/elementor/service.js";
import { mockClient, jsonResponse } from "./helpers.js";
import { executeWpApiTool } from "../../mcp/router.js";
import { toToolResult } from "../../mcp/result-presenter.js";

/** 验证活动 Kit 的数字及字符串 ID，以及完整嵌套设置均能通过只读请求返回。 */
test("活动 Kit 查询解析 ID 并读取完整私有设置", async () => {
  for (const active of [42, "42", { value: "42" }, { elementor_active_kit: 42 }, { success: true, data: { value: "42" } }]) {
    const settings = { system_colors: [{ _id: "primary", color: "#123456" }], custom_css: "", enabled: false };
    const mock = mockClient((_, index) => jsonResponse(index === 0 ? active : { id: 42, meta: { _elementor_page_settings: settings } }));
    assert.deepEqual(await executeElementorTool("wp_elementor_kit_query", mock.client, {}), { kit_id: 42, settings });
    assert.deepEqual(mock.requests.map((request) => request.url.pathname), [
      "/site/wp-json/elementor/v1/settings/elementor_active_kit", "/site/wp-json/wp/v2/elementor_library/42"
    ]);
    assert.ok(mock.requests.every((request) => request.init.method === "GET"));
    assert.equal(mock.requests[1].url.searchParams.get("context"), "edit");
    assert.equal(mock.requests[1].url.searchParams.get("_fields"), "id,meta._elementor_page_settings");
  }
});

/** Elementor 返回业务失败时，即使附带 ID 也不能继续读取文章。 */
test("活动 Kit 查询拒绝失败包装", async () => {
  const mock = mockClient(() => jsonResponse({ success: false, data: { value: "42" } }));
  await assert.rejects(queryElementorKit(mock.client), /unsuccessful response/);
  assert.equal(mock.requests.length, 1);
});

/** 无效活动 ID 应立即失败，不能继续请求其他文章。 */
test("无效活动 Kit ID 不触发文章查询", async () => {
  for (const active of [0, -1, null, true, {}, "42abc", 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const mock = mockClient(() => jsonResponse(active));
    await assert.rejects(queryElementorKit(mock.client), /positive integer kit ID/);
    assert.equal(mock.requests.length, 1);
  }
});

/** 区分合法空设置、未暴露的私有字段和格式错误，避免返回误导性空结果。 */
test("Kit 设置校验保留空对象并拒绝缺失或损坏数据", async () => {
  for (const settings of [{}, []]) {
    const mock = mockClient((_, index) => jsonResponse(index === 0 ? 42 : { meta: { _elementor_page_settings: settings } }));
    assert.deepEqual(await queryElementorKit(mock.client), { kit_id: 42, settings: {} });
  }
  for (const meta of [{}, { _elementor_page_settings: null }, { _elementor_page_settings: [1] }, { _elementor_page_settings: "broken" }]) {
    const mock = mockClient((_, index) => jsonResponse(index === 0 ? 42 : { meta }));
    await assert.rejects(queryElementorKit(mock.client), /_elementor_page_settings/);
  }
});

/** 上游权限错误必须传播，不将请求失败伪装成没有设置。 */
test("Kit 查询传播站点认证和权限错误", async () => {
  for (const failureIndex of [0, 1]) {
    const mock = mockClient((_, index) => index === failureIndex
      ? jsonResponse({ code: "rest_forbidden", message: "Denied" }, 403) : jsonResponse(42));
    await assert.rejects(queryElementorKit(mock.client), /Denied/);
    assert.equal(mock.requests.length, failureIndex + 1);
  }
});

/** 验证 MCP 分派选择用户指定的连接，且默认概览不会省略 Kit 设置。 */
test("MCP Kit 查询使用指定站点并保留完整设置", async () => {
  const settings = { custom_colors: [{ color: "#abcdef" }] };
  const mock = mockClient((_, index) => jsonResponse(index === 0 ? 42 : { meta: { _elementor_page_settings: settings } }));
  const result = await executeWpApiTool("wp_elementor_kit_query", { client: "demo" }, {
    /** 确认连接选择字段已传递到解析器并返回隔离的测试客户端。 */
    resolveConnectionImpl: async (input) => {
      assert.equal(input.client, "demo");
      return { client: mock.client, siteUrl: "https://example.test/site", chufanPassword: "" };
    }
  });
  const presented = await toToolResult("wp_elementor_kit_query", result, {});
  assert.deepEqual(presented.structuredContent.result, { kit_id: 42, settings });
});
