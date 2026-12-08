import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer } from "../../mcp/server.js";
import { manageElementorSettings, refreshElementorCache } from "../../features/elementor/service.js";
import { toToolResult } from "../../mcp/result-presenter.js";
import { mockClient, jsonResponse, requestBody } from "./helpers.js";

/** 构造具有未修改设置和模板条件的 Elementor 文档，用于验证字段保留。 */
function document() {
  return { id: 42, status: "draft", password: "", template: "default", meta: {
    /** 编辑器启用标志。 */
    _elementor_edit_mode: "builder",
    /** 已有页面设置包含嵌套内容。 */
    _elementor_page_settings: { hide_title: "", custom_css: "body {}", background: { color: "red" } },
    /** 初始模板显示条件。 */
    _elementor_conditions: ["include/general"]
  } };
}

/** 验证官方缓存接口接受空返回、拒绝业务失败并传播权限错误。 */
test("缓存工具使用官方 DELETE 路由且不伪报成功", async () => {
  const mock = mockClient(() => jsonResponse(null));
  assert.equal((await refreshElementorCache(mock.client)).cache_refreshed, true);
  assert.equal(mock.requests[0].init.method, "DELETE");
  assert.equal(mock.requests[0].url.pathname, "/site/wp-json/elementor/v1/cache");
  for (const value of [false, { success: false }]) {
    await assert.rejects(refreshElementorCache(mockClient(() => jsonResponse(value)).client), /failure/);
  }
  await assert.rejects(refreshElementorCache(mockClient(() => jsonResponse({ code: "rest_forbidden", message: "Denied" }, 403)).client), /Denied/);
});

/** 设置读取保持只读，不泄露当前密码，兼容 PHP 空数组。 */
test("设置读取返回完整设置但不返回密码", async () => {
  const mock = mockClient(() => jsonResponse({ ...document(), password: "secret" }));
  const result = await manageElementorSettings(mock.client, { operation: "get", postId: 42 });
  assert.equal(result.password_protected, true);
  assert.equal(JSON.stringify(result).includes("secret"), false);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].init.method, "GET");
  assert.equal(mock.requests[0].url.searchParams.get("context"), "edit");
});

/** 更新真实请求只提交设置差异，同时保留未指定字段并刷新缓存。 */
test("页面设置合并、删除及可见性布局字段正确映射", async () => {
  let entity: Record<string, unknown> = document();
  const mock = mockClient((request) => {
    if (request.init.method === "DELETE") return jsonResponse(null);
    if (request.init.method === "POST") {
      const body = requestBody(request);
      entity = { ...entity, ...body, meta: { ...entity.meta as object, ...body.meta as object } };
    }
    return jsonResponse(request.init.method === "POST" ? saved() : entity);
  });
  const result = await manageElementorSettings(mock.client, { operation: "update", postId: 42,
    pageSettings: { hide_title: "yes" }, removePageSettings: ["custom_css"], status: "private", password: "", template: "elementor_canvas" });
  assert.ok("stage" in result);
  assert.equal(result.stage, "complete");
  assert.deepEqual(requestBody(mock.requests[1]), { status: "private", password: "", template: "elementor_canvas",
    meta: { _elementor_page_settings: { hide_title: "yes", background: { color: "red" } } } });
  assert.deepEqual(mock.requests.map((request) => request.init.method), ["GET", "POST", "GET", "DELETE"]);
});

/** 条件仅适用于模板库，空数组清除，保留其他元数据且不声称验证前端。 */
test("模板显示条件可以单独清空", async () => {
  const mock = mockClient((request, index) => jsonResponse(request.url.pathname.includes("templates-conditions") ? true : request.init.method === "DELETE" ? null : request.init.method === "POST" ? saved()
    : index < 2 ? document() : { ...document(), meta: { ...document().meta, _elementor_conditions: [] } }));
  const result = await manageElementorSettings(mock.client, { operation: "update", postId: 42, postType: "elementor_library", conditions: [] });
  assert.deepEqual(requestBody(mock.requests[1]), { meta: {} });
  assert.equal(String(mock.requests[2].init.body), "");
  assert.equal(result.display_conditions_verified, false);
  assert.ok("stage" in result);
  assert.equal(result.stage, "complete");
  assert.match(mock.requests[0].url.pathname, /elementor_library\/42$/);
});

/** 无修改时仍提交 REST 保存；无效设置、危险键和未暴露的元数据都禁止写入。 */
test("设置工具拒绝无效输入且相同值仍提交 REST 保存", async () => {
  const unchanged = mockClient((request) => jsonResponse(request.init.method === "POST" ? saved() : document()));
  const same = await manageElementorSettings(unchanged.client, { operation: "update", postId: 42, status: "draft" });
  assert.ok("stage" in same);
  assert.equal(same.stage, "complete");
  assert.equal(unchanged.requests.length, 4);
  for (const fields of [{}, { conditions: [] }, { pageSettings: { template: "default" } },
    { pageSettings: JSON.parse('{"__proto__":{}}') }, { pageSettings: { hide_title: "yes" }, removePageSettings: ["hide_title"] }]) {
    const mock = mockClient(() => jsonResponse(document()));
    await assert.rejects(manageElementorSettings(mock.client, { operation: "update", postId: 42, ...fields }));
    assert.ok(mock.requests.every((request) => request.init.method === "GET"));
  }
  const missing = mockClient(() => jsonResponse({ meta: { _elementor_edit_mode: "builder" } }));
  await assert.rejects(manageElementorSettings(missing.client, { operation: "update", postId: 42, pageSettings: {} }), /page_settings/);
});

/** 写入不确定、回读不一致和缓存失败必须准确区分，避免重试已成功的写入。 */
test("设置工具报告各阶段部分失败", async () => {
  for (const failure of ["write_unknown", "verification", "cache"]) {
    const mock = mockClient((request, index) => {
      if (failure === "write_unknown" && request.init.method === "POST") throw new Error("Network failure");
      if (request.init.method === "DELETE") return jsonResponse(false);
      if (request.init.method === "POST") return jsonResponse(saved());
      return jsonResponse({ ...document(), status: index >= 2 && failure === "cache" ? "private" : "draft" });
    });
    const result = await manageElementorSettings(mock.client, { operation: "update", postId: 42, status: "private" });
    assert.ok("stage" in result);
  assert.equal(result.stage, failure);
    assert.equal(result.cache_refreshed, false);
    assert.equal(mock.requests.filter((request) => request.init.method === "POST").length, 1);
    const presented = await toToolResult("wp_elementor_settings", result, {});
    assert.ok("isError" in presented);
    assert.equal(presented.isError, true);
  }
});

/** 构造 WordPress 接受内容更新的普通回执，不声称执行编辑器保存。 */
function saved() {
  return { id: 42 };
}

/** Pro 业务失败及锁定响应不能误报条件保存成功。 */
test("Pro 保存必须明确返回 true，失败不回退写条件 meta", async () => {
  for (const response of [false, { success: true }, { locked: true }]) {
    const mock = mockClient((request) => jsonResponse(request.url.pathname.includes("templates-conditions") ? response : document()));
    const result = await manageElementorSettings(mock.client, { operation: "update", postId: 42,
      postType: "elementor_library", conditions: [] });
    assert.ok("stage" in result);
    assert.equal(result.stage, "write_unknown");
    assert.equal(mock.requests.length, 3);
    assert.match(mock.requests[2].url.pathname, /elementor\/v1\/site-editor\/templates-conditions\/42\/$/);
  }
  const missing = mockClient((request) => request.init.method === "POST"
    ? jsonResponse({ code: "rest_no_route", message: "Bridge missing" }, 404) : jsonResponse(document()));
  await assert.rejects(manageElementorSettings(missing.client, { operation: "update", postId: 42, status: "draft" }), /Bridge missing/);
  assert.equal(missing.requests.length, 2);
});

/** 验证 Pro 真实接口读取的嵌套表单及保存后的人工操作提示。 */
test("Pro 条件使用表单提交并明确提示可能需要手动保存", async () => {
  const conditions = ["include/singular/page/42", "exclude/general"];
  const mock = mockClient((request, index) => {
    if (request.url.pathname.includes("templates-conditions")) {
      const form = new URLSearchParams(String(request.init.body));
      assert.equal(form.get("conditions[0][type]"), "include");
      assert.equal(form.get("conditions[0][sub_id]"), "42");
      assert.equal(form.get("conditions[1][name]"), "general");
      assert.equal(form.get("conditions[1][sub_id]"), "");
      assert.match(new Headers(request.init.headers).get("content-type")!, /application\/x-www-form-urlencoded/);
      return jsonResponse(true);
    }
    return jsonResponse(index > 2 ? { ...document(), meta: { ...document().meta, _elementor_conditions: conditions } } : document());
  });
  const result = await manageElementorSettings(mock.client, { operation: "update", postId: 42, postType: "elementor_library", conditions });
  assert.ok("elementor_saved" in result);
  assert.equal(result.elementor_saved, false);
  assert.equal(result.conditions_cache_regenerated, true);
  assert.match(result.manual_save_note, /manually/);
  assert.equal(result.stage, "complete");
  assert.equal(Object.hasOwn(requestBody(mock.requests[1]).meta as object, "_elementor_conditions"), false);
});

/** 通过实际 MCP 内存连接验证新增工具注册、参数校验及站点分派。 */
test("MCP 暴露并执行缓存和设置工具", async (t) => {
  const mock = mockClient((request) => jsonResponse(request.init.method === "DELETE" ? null : document()));
  const server = createWpApiMcpServer({ toolGroups: ["elementor"],
    /** 将用户选中的连接替换成隔离测试客户端。 */
    resolveConnectionImpl: async () => ({ client: mock.client, siteUrl: "https://example.test/site", chufanPassword: "" }) });
  const client = new Client({ name: "elementor-settings-test", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  assert.ok(names.includes("wp_elementor_settings"));
  assert.ok(names.includes("wp_elementor_cache_refresh"));
  for (const call of [{ name: "wp_elementor_settings", arguments: { client: "demo", operation: "get", postId: 42 } },
    { name: "wp_elementor_cache_refresh", arguments: { client: "demo" } }]) {
    const result = await client.callTool(call);
    assert.notEqual(result.isError, true, JSON.stringify(result));
  }
});
