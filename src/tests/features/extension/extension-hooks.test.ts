import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerResources, getResourceConfig, isResourceName } from "../../../features/base/resources/definitions.js";
import { registerSchemaHook, registerSchemas, queryWpSchema, type SchemaDefinition } from "../../../features/base/schema/service.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

test("任意注册资源自动进入 MCP 参数并复用 CRUD 和写入 Hook", async t => {
  registerResources({
    books: {
      /** 示例拓展提供内容资源。 */
      type: "post",
      /** 别名映射到真实的原生 REST 路径。 */
      route: "book",
      /** 内容默认移入回收站。 */
      deleteMode: "trash",
      /** 示例资源使用自定义分类字段。 */
      categoryField: "book_genre",
      /** 示例 Hook 在请求前拒绝旧字段。 */
      validateMeta(meta) { if (Object.hasOwn(meta, "retired")) throw new Error("Retired book field"); }
    }
  });
  const mock = mockClient(() => jsonResponse({ id: 12 }));
  const server = createWpApiMcpServer({ resolveClientImpl: async () => mock.client });
  const client = new Client({ name: "extension-hooks", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(right);
  await client.connect(left);
  const tools = (await client.listTools()).tools;
  assert.match(JSON.stringify(tools.find(tool => tool.name === "wp_resource_create")?.inputSchema), /books/);
  const created = await client.callTool({ name: "wp_resource_create", arguments: {
    client: "test", target: { type: "post", resource: "books" }, data: { title: "Book", categories: [4], meta: { isbn: "123" } }
  } });
  assert.equal(created.isError, undefined);
  assert.equal(mock.requests[0].url.pathname, "/site/wp-json/wp/v2/book");
  assert.deepEqual(requestBody(mock.requests[0]), { title: "Book", book_genre: [4], meta: { isbn: "123" } });
  const rejected = await client.callTool({ name: "wp_resource_create", arguments: {
    client: "test", target: { type: "post", resource: "books" }, data: { meta: { retired: true } }
  } });
  assert.equal(rejected.isError, true);
  const wrongType = await client.callTool({ name: "wp_resource_create", arguments: {
    client: "test", target: { type: "taxonomy", resource: "books" }, data: { name: "Book" }
  } });
  assert.equal(wrongType.isError, true);
  assert.equal(mock.requests.length, 1);
  assert.throws(() => registerResources({ books: getResourceConfig("books") }), /already registered/);
  assert.throws(() => registerResources({ candidate: getResourceConfig("books"), posts: getResourceConfig("posts") }), /already registered/);
  assert.equal(isResourceName("candidate"), false);
});

test("模式 Hook 可组合、替换及撤销，返回值修改不会污染后续查询", () => {
  const original = queryWpSchema({ schema: "page", section: "full" }) as SchemaDefinition;
  const removeFirst = registerSchemaHook("test:note", definition => {
    definition.notes.push("first");
    return definition;
  });
  const removeReplacement = registerSchemaHook("test:note", definition => {
    definition.notes.push("replacement");
    return definition;
  });
  const removeSecond = registerSchemaHook("test:second", definition => {
    definition.notes.push("second");
    return definition;
  });
  try {
    removeFirst();
    const full = queryWpSchema({ schema: "page", section: "full" }) as SchemaDefinition;
    assert.deepEqual(full.notes.slice(-2), ["replacement", "second"]);
    full.notes.push("pollution");
    assert.deepEqual((queryWpSchema({ schema: "page", section: "full" }) as SchemaDefinition).notes.slice(-2), ["replacement", "second"]);
  } finally {
    removeReplacement();
    removeSecond();
  }
  assert.deepEqual(queryWpSchema({ schema: "page", section: "full" }), original);
  assert.match(JSON.stringify(original.writeShape), /custom_code_enabled/);
  assert.ok(original.mcpTools.includes("wp_elementor_pull"));
  assert.ok(original.mcpTools.includes("wp_seo_query"));
  assert.equal(original.notes.filter(note => note.includes("Jelly Editor")).length, 1);
});

test("模式注册复制输入，拒绝覆盖原生定义并原子拒绝重复注册", () => {
  const definition = queryWpSchema({ schema: "post", section: "full" }) as SchemaDefinition;
  definition.name = "custom-book";
  registerSchemas({ "custom-book": definition });
  definition.title = "polluted";
  assert.notEqual((queryWpSchema({ schema: "custom-book", section: "full" }) as SchemaDefinition).title, "polluted");
  assert.throws(() => registerSchemas({ candidate: { ...definition, name: "candidate" }, post: { ...definition, name: "post" } }), /already registered/);
  assert.throws(() => queryWpSchema({ schema: "candidate" }), /Unknown schema/);
});
