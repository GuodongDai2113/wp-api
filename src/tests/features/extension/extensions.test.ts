import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";
import { executeWpApiTool, WP_API_TOOL_NAMES } from "../../../mcp/router.js";
import { validateExtensions } from "../../../mcp/extensions.js";

test("拓展配置隔离资源、模式和 Hook，并发调用互不污染", async t => {
  const clients: Client[] = [];
  for (const extensions of [[], ["product"], ["editor"], ["elementor"]]) {
    const server = createWpApiMcpServer({ extensions });
    const client = new Client({ name: "isolated-extensions", version: "1" });
    t.after(async () => { await client.close(); await server.close(); });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await server.connect(right);
    await client.connect(left);
    clients.push(client);
    // 修改传入数组不得改变已创建实例。
    extensions.push("seo");
  }
  const toolLists = await Promise.all(clients.map(client => client.listTools()));
  const targets = toolLists.map(result => JSON.stringify(result.tools.find(tool => tool.name === "wp_resource_query")?.inputSchema));
  assert.doesNotMatch(targets[0], /products|elementor_library/);
  assert.match(targets[1], /products/);
  assert.doesNotMatch(targets[1], /elementor_library/);
  assert.match(targets[3], /elementor_library/);
  for (const result of toolLists) assert.equal(result.tools.some(tool => tool.name === "wp_seo_query"), false);
  const results = await Promise.all(clients.map(client => client.callTool({ name: "wp_schema_query", arguments: { detail: "full" } })));
  const schemas = results.map(result => JSON.stringify(result.structuredContent));
  assert.doesNotMatch(schemas[0], /custom_code_|Jelly|wp_seo_|wp_elementor_/);
  assert.match(schemas[1], /Jelly Catalog/);
  assert.doesNotMatch(schemas[1], /custom_code_|wp_seo_|wp_elementor_/);
  assert.match(schemas[2], /custom_code_enabled/);
  assert.doesNotMatch(schemas[3], /custom_code_enabled/);
  const denied = await clients[0].callTool({ name: "wp_schema_query", arguments: { schema: "product" } });
  assert.equal(denied.isError, true);
  await assert.rejects(executeWpApiTool("wp_resource_query", {
    target: { type: "post", resource: "products" }, operation: "get", id: 1
  }, { extensions: [], resolveClientImpl: async () => ({ request: () => { throw new Error("unexpected network"); } }) as never }), /Unknown resource/);
});

/** 无论启用哪些拓展，均必须向 MCP 客户端提供的基础工具。 */
const baseTools = [
  "wp_client_query", "wp_schema_query", "wp_route_query",
  "wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete",
  "wp_menu_query", "wp_menu_create", "wp_menu_update", "wp_menu_delete",
  "wp_settings_query", "wp_settings_update", "wp_link_query", "wp_link_replace",
  "wp_media_query", "wp_media_upload", "wp_media_update", "wp_media_delete",
  "wp_packages_query", "wp_packages_activate", "wp_packages_deactivate"
];

for (const groups of [undefined, [], ["seo"], ["elementor"], ["inquiries"], ["seo", "inquiries"], ["packages"]]) {
  test(`拓展配置 ${JSON.stringify(groups)} 始终保留 base 并只加载选中的拓展工具`, async t => {
    const server = createWpApiMcpServer({ extensions: groups });
    const client = new Client({ name: "extensions", version: "1" });
    t.after(async () => { await client.close(); await server.close(); });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await server.connect(right);
    await client.connect(left);
    const actual = (await client.listTools()).tools.map(tool => tool.name).sort();
    const expected = [...baseTools, ...WP_API_TOOL_NAMES.filter(name =>
      ["seo", "elementor", "inquiry"].some(group => name.startsWith(`wp_${group}_`) && (groups === undefined || groups.includes(group === "inquiry" ? "inquiries" : group)))
    ), ...(groups === undefined || groups.includes("packages") ? ["wp_packages_install"] : [])].sort();
    assert.deepEqual(actual, expected);
    assert.equal(actual.includes("wp_packages_install"), groups === undefined || groups.includes("packages"));
  });
}

test("禁用拓展不能绕过路由直接执行，基础名称和未知拓展名被拒绝", async () => {
  for (const group of ["resources", "menus", "settings", "media", "unknown"]) {
    assert.throws(() => validateExtensions([group]), /extensions/);
    assert.throws(() => createWpApiMcpServer({ extensions: [group] }), /extensions/);
  }
  for (const name of ["wp_seo_query", "wp_elementor_pull", "wp_inquiry_query", "wp_packages_install"] as const) {
    await assert.rejects(executeWpApiTool(name, {}, {
      extensions: [],
      /** 禁用工具不得读取账号、文件或发出网络请求。 */
      resolveClientImpl: async () => { throw new Error("unexpected client resolution"); }
    }), /Extension tool is disabled/);
  }
  assert.ok(await executeWpApiTool("wp_schema_query", {}, { extensions: [] }));
});
