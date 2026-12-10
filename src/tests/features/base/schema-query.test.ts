import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { schema } from "../../../features/index.js";
import { queryWpSchema, WP_SCHEMA_NAMES, WP_SCHEMA_SECTIONS, type SchemaQueryInput } from "../../../features/base/schema/index.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";
import { executeWpApiTool, WP_API_TOOL_NAMES } from "../../../mcp/router.js";

test("模式目录的新导出、输入与列表字段一致，分段定义保持完整", async () => {
  assert.equal(schema.queryWpSchema, queryWpSchema);
  const directory = queryWpSchema();
  assert.ok("schemas" in directory);
  assert.deepEqual(directory.schemas.map(({ name }) => name), [...WP_SCHEMA_NAMES]);
  assert.equal("structures" in directory, false);
  for (const schema of WP_SCHEMA_NAMES) {
    const input: SchemaQueryInput = { schema, section: "full" };
    const full = queryWpSchema(input);
    assert.ok("writeShape" in full);
    assert.equal(full.name, schema);
    for (const section of WP_SCHEMA_SECTIONS) {
      const result = await executeWpApiTool("wp_schema_query", { schema, section });
      if (section === "full") assert.deepEqual(result, full);
      else if (section === "overview") {
        assert.ok(result && typeof result === "object" && "name" in result);
        assert.equal(result.name, schema);
        assert.equal("writeShape" in result, false);
      } else {
        const value: Record<string, unknown> = section === "write" ? full.writeShape : section === "response" ? full.responseShape : full.example;
        assert.deepEqual(result, { name: schema, section, value });
      }
    }
  }
  assert.throws(() => queryWpSchema({ section: "write" }), /requires a schema name/);
  assert.throws(() => queryWpSchema({ schema: "missing" }), /Unknown schema:/);
  assert.throws(() => queryWpSchema({ schema: "product", section: "missing" }), /Unknown schema section:/);
  assert.equal((WP_API_TOOL_NAMES as readonly string[]).includes("wp_structure_get"), false);
});

test("MCP 注册与调用仅使用新工具和 schema 参数，保留基础工具及紧凑响应设定", async (t) => {
  const server = createWpApiMcpServer({ extensions: [] });
  const client = new Client({ name: "schema-query-test", version: "1.0.0" });
  t.after(async () => { await client.close(); await server.close(); });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const { tools } = await client.listTools();
  assert.ok(tools.some(({ name }) => name === "wp_link_query"));
  assert.ok(tools.some(({ name }) => name === "wp_link_replace"));
  assert.equal(tools.some(({ name }) => name.startsWith("wp_seo_link_")), false);
  assert.equal(tools.some(({ name }) => name === "wp_structure_get"), false);
  const tool = tools.find(({ name }) => name === "wp_schema_query");
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}).sort(), ["detail", "find", "schema", "section"]);
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.equal(tool.annotations?.openWorldHint, false);
  assert.match(client.getInstructions() ?? "", /wp_schema_query/);
  assert.doesNotMatch(client.getInstructions() ?? "", /wp_structure_get/);
  const result = await client.callTool({ name: "wp_schema_query", arguments: { schema: "post", section: "overview" } });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, { result: queryWpSchema({ schema: "post" }) });
  assert.deepEqual(result.content, [{ type: "text", text: "Result is available in structuredContent.result.\n" }]);
  const directory = await client.callTool({ name: "wp_schema_query", arguments: {} });
  assert.deepEqual(directory.structuredContent, { result: await executeWpApiTool("wp_schema_query", {}, { extensions: [] }) });
  const found = await client.callTool({ name: "wp_schema_query", arguments: { find: { text: "post", context: 0 } } });
  assert.equal(found.isError, undefined);
  const matches = (found.structuredContent as { result: { total: number; matches: { snippet: string }[] } }).result;
  assert.ok(matches.total > 0);
  assert.ok(matches.matches.every((match) => match.snippet.toLowerCase() === "post"));
  const invalid = await client.callTool({ name: "wp_schema_query", arguments: { schema: "missing" } });
  assert.equal(invalid.isError, true);
});

test("媒体、软件包和询价仅注册收敛后的工具接口", async (t) => {
  const server = createWpApiMcpServer({ extensions: ["inquiries"] });
  const client = new Client({ name: "consolidated-tools-test", version: "1.0.0" });
  t.after(async () => { await client.close(); await server.close(); });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const names = (await client.listTools()).tools.map(({ name }) => name);
  for (const tool of (await client.listTools()).tools.filter(({ name }) => name.startsWith("wp_media_"))) {
    assert.doesNotMatch(JSON.stringify(tool.inputSchema), /categories|media_category|Jelly Editor/);
  }
  assert.doesNotMatch(JSON.stringify(queryWpSchema({ schema: "media", section: "full" })), /categories|media_category|Jelly Editor/);
  const removedCategory = await client.callTool({ name: "wp_media_update", arguments: {
    mediaId: 1, data: { categories: [3] }
  } });
  assert.equal(removedCategory.isError, true);
  for (const name of [
    "wp_media_query", "wp_media_upload", "wp_media_update", "wp_media_delete",
    "wp_packages_query", "wp_packages_activate", "wp_packages_deactivate",
    "wp_inquiry_query"
  ]) assert.ok(names.includes(name), `missing tool ${name}`);
  for (const name of [
    "wp_packages_install", "wp_media_list", "wp_media_get", "wp_media_batch_import", "wp_media_alt_update", "wp_media_category_list",
    "wp_package_list", "wp_package_get", "wp_package_update", "wp_package_pack_plugin",
    "wp_inquiry_list", "wp_inquiry_get"
  ]) assert.equal(names.includes(name), false, `legacy tool remains registered: ${name}`);
  const resourceQuery = (await client.listTools()).tools.find(({ name }) => name === "wp_resource_query");
  assert.doesNotMatch(JSON.stringify(resourceQuery?.inputSchema.properties?.target), /media-categories/);
  assert.throws(() => queryWpSchema({ schema: "media-category" }), /Unknown schema/);
  const removedResource = await client.callTool({ name: "wp_resource_query", arguments: {
    client: "demo", operation: "list", target: { type: "taxonomy", resource: "media-categories" }
  } });
  assert.equal(removedResource.isError, true);
  const apiRoute = (await client.listTools()).tools.find(({ name }) => name === "wp_route_query");
  assert.match(JSON.stringify(apiRoute?.inputSchema.properties?.detail), /"enum":\["overview","full"\]/);
});


test("Elementor 注册 Kit、文档、缓存与设置工具，上传必须指定文件及目标", async (t) => {
  const server = createWpApiMcpServer({ extensions: ["elementor"] });
  const client = new Client({ name: "elementor-files-test", version: "1.0.0" });
  t.after(async () => { await client.close(); await server.close(); });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.filter(({ name }) => name.startsWith("wp_elementor_")).map(({ name }) => name).sort(),
    ["wp_elementor_cache_refresh", "wp_elementor_create", "wp_elementor_kit_query", "wp_elementor_pull", "wp_elementor_push", "wp_elementor_settings"]);
  const push = tools.find(({ name }) => name === "wp_elementor_push")!;
  assert.ok(push.inputSchema.required?.includes("file"));
  assert.ok(push.inputSchema.required?.includes("postId"));
  assert.equal(push.inputSchema.properties?.dataFile, undefined);
  const pull = tools.find(({ name }) => name === "wp_elementor_pull")!;
  assert.ok(pull.inputSchema.properties?.format);
  assert.ok(pull.inputSchema.properties?.filename);
  assert.doesNotMatch(client.getInstructions() ?? "", /wp_elementor_inspect|wp_elementor_edit/);
});
