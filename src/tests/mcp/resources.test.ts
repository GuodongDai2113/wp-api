import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerResources } from "../../features/base/resources/definitions.js";
import { registerExtensionDefinitions } from "../../features/support/extension-scope.js";
import { createWpApiMcpServer, executeWpApiTool } from "../../mcp/index.js";
import { jsonResponse, mockClient, requestBody } from "../features/helpers.js";

/** 用独立的注册键、原生标识和路由验证拓展不会依赖复数命名约定。 */
test("Post and term tools isolate extension identifiers and route CRUD by registration", async (t) => {
  registerExtensionDefinitions("library", () =>
    registerResources({
      /** 自定义文章类型及关联分类字段。 */
      books: {
        /** 内容资源类型。 */
        type: "post",
        /** WordPress 注册的文章类型。 */
        wpName: "book",
        /** 自定义 REST 路径。 */
        route: "library-books",
        /** 删除时先移入回收站。 */
        deleteMode: "trash",
        /** 写入分类编号时使用的 REST 字段。 */
        categoryField: "genres",
      },
      /** 省略原生标识时默认使用注册键。 */
      genre: {
        /** 分类项资源类型。 */
        type: "taxonomy",
        /** 分类法对应的 REST 路径。 */
        route: "genres",
        /** 分类项只能永久删除。 */
        deleteMode: "force",
      },
    }),
  );
  assert.throws(
    () => registerResources({ other: { type: "post", wpName: "book", route: "other", deleteMode: "trash" } }),
    /Duplicate/,
  );
  const mock = mockClient(({ url, init }) => {
    if (init.method === "DELETE") return jsonResponse({ deleted: true, previous: { id: 7 } });
    if (init.method === "GET" && !url.pathname.endsWith("/7"))
      return jsonResponse([{ id: 7, genres: [5] }], 200, [1, 1]);
    return jsonResponse({ id: 7, name: "History", title: { rendered: "Test" } });
  });
  /** 在内存中连接两个共享注册表、拓展可见性不同的实例。 */
  async function connect(extensions?: string[]) {
    const server = createWpApiMcpServer({ extensions, resolveClientImpl: async () => mock.client });
    const client = new Client({ name: "resource-test", version: "1" });
    t.after(async () => {
      await client.close();
      await server.close();
    });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await server.connect(right);
    await client.connect(left);
    return client;
  }
  const [enabled, base] = await Promise.all([connect(), connect([])]);
  for (const client of [enabled, base]) {
    const list = (await client.listTools()).tools;
    for (const family of ["post", "term"]) {
      const post = family === "post";
      for (const action of ["query", "create", "update", "delete"]) {
        const props = list.find((tool) => tool.name === `wp_${family}_${action}`)?.inputSchema.properties;
        assert.ok(props && !("target" in props));
        const expected = post ? ["post", "page"] : ["category", "post_tag"];
        if (client === enabled) expected.push(post ? "book" : "genre");
        assert.deepEqual((props[post ? "postType" : "taxonomy"] as { enum: string[] }).enum, expected);
        if (action === "query") {
          assert.equal("status" in props, post);
          assert.equal("hideEmpty" in props, !post);
        }
      }
    }
  }
  for (const [name, args] of [
    ["wp_post_create", { postType: "book", data: { name: "Invalid" } }],
    ["wp_term_update", { taxonomy: "genre", id: 7, data: { title: "Invalid" } }],
    ["wp_term_delete", { taxonomy: "genre", id: 7 }],
  ] as const)
    assert.equal((await enabled.callTool({ name, arguments: { client: "demo", ...args } })).isError, true);
  await assert.rejects(
    executeWpApiTool(
      "wp_post_query",
      { postType: "book", operation: "get", id: 7 },
      { extensions: [], resolveClientImpl: async () => mock.client },
    ),
    /Unknown postType/,
  );
  assert.equal(mock.requests.length, 0);
  for (const family of ["post", "term"]) {
    const post = family === "post";
    const selector = post ? { postType: "book" } : { taxonomy: "genre" };
    const data = post ? { title: "Test", categories: [5] } : { name: "History" };
    for (const [action, args] of [
      ["query", { operation: "list" }],
      ["create", { data }],
      ["update", { id: 7, data }],
      ["delete", { id: 7, force: true }],
    ] as const) {
      const result = await enabled.callTool({
        name: `wp_${family}_${action}`,
        arguments: { client: "demo", ...selector, ...args },
      });
      assert.ok(!result.isError, JSON.stringify(result.content));
      const request = mock.requests.at(-1)!;
      assert.equal(
        request.url.pathname,
        "/site/wp-json/wp/v2/" +
          (post ? "library-books" : "genres") +
          (action === "update" || action === "delete" ? "/7" : ""),
      );
      if (post && action === "query") assert.match(request.url.searchParams.get("_fields")!, /genres/);
      if (post && action === "create") assert.deepEqual(requestBody(request).genres, [5]);
    }
  }
});

/** 通过真实 MCP 参数解析验证只读目录、筛选和写入，所有远程请求由测试连接接收。 */
test("Registry, post filters, tag CRUD and page fields pass through the MCP protocol", async (t) => {
  const mock = mockClient(({ url, init }) => {
    if (init.method === "DELETE") return jsonResponse({ deleted: true, previous: { id: 7 } });
    if (init.method === "GET" && /\/(posts|tags)$/.test(url.pathname))
      return jsonResponse([{ id: 7, tags: [3] }], 200, [1, 1]);
    return jsonResponse({ id: 7, slug: "example" });
  });
  const server = createWpApiMcpServer({ extensions: [], resolveClientImpl: async () => mock.client });
  const client = new Client({ name: "native", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  /** 校验请求成功且恰好访问一个预期路径。 */
  async function call(name: string, input: Record<string, unknown>, route: string) {
    const count = mock.requests.length;
    const result = await client.callTool({ name, arguments: { client: "test", ...input } });
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.equal(mock.requests.length, count + 1);
    const request = mock.requests[count];
    assert.equal(request.url.pathname, "/site/wp-json/wp/v2/" + route);
    return request;
  }
  for (const [resource, route, name] of [
    ["postTypes", "types", "page"],
    ["taxonomies", "taxonomies", "post_tag"],
    ["statuses", "statuses", "draft"],
  ]) {
    await call("wp_registry_query", { resource, operation: "list" }, route);
    const req = await call(
      "wp_registry_query",
      { resource, operation: "get", name, context: "edit" },
      route + "/" + name,
    );
    assert.equal(req.url.searchParams.get("context"), "edit");
  }
  const after = "2025-01-01T00:00:00Z",
    before = "2026-01-01T00:00:00Z";
  for (const operation of ["list", "count"]) {
    const req = await call(
      "wp_post_query",
      {
        postType: "post",
        operation,
        slug: ["a", "b"],
        author: 9,
        categories: [1, 2],
        tags: [3],
        order: "desc",
        orderBy: "modified",
        exclude: [4, 5],
        after,
        before,
      },
      "posts",
    );
    for (const [key, value] of Object.entries({
      slug: "a,b",
      author: "9",
      categories: "1,2",
      tags: "3",
      order: "desc",
      orderby: "modified",
      exclude: "4,5",
      after,
      before,
    })) {
      assert.equal(req.url.searchParams.get(key), value);
    }
  }
  const post = await call(
    "wp_post_create",
    { postType: "post", data: { dateGmt: after, tags: [], title: "A" } },
    "posts",
  );
  assert.deepEqual(requestBody(post), { date_gmt: after, tags: [], title: "A" });
  const page = await call(
    "wp_post_update",
    { postType: "page", id: 7, data: { parent: 0, menuOrder: 0, date: "2026-01-01T09:00:00" } },
    "pages/7",
  );
  assert.deepEqual(requestBody(page), { parent: 0, menu_order: 0, date: "2026-01-01T09:00:00" });
  const taxonomy = "post_tag";
  const tags = await call("wp_term_query", { taxonomy, operation: "list", slug: "guides" }, "tags");
  assert.equal(tags.url.searchParams.get("slug"), "guides");
  await call("wp_term_create", { taxonomy, data: { name: "Guides" } }, "tags");
  await call("wp_term_update", { taxonomy, id: 7, data: { slug: "news" } }, "tags/7");
  await call("wp_term_delete", { taxonomy, id: 7, force: true }, "tags/7");
  const count = mock.requests.length;
  for (const [name, args] of [
    ["wp_registry_query", { resource: "statuses", operation: "get" }],
    ["wp_registry_query", { resource: "postTypes", operation: "list", name: "post" }],
    ["wp_post_query", { postType: "post", operation: "get", id: 7, slug: "a" }],
    ["wp_post_query", { postType: "page", operation: "count", tags: [1] }],
    ["wp_term_query", { taxonomy, operation: "list", parent: 0 }],
    ["wp_term_create", { taxonomy, data: { name: "X", parent: 1 } }],
    ["wp_post_update", { postType: "post", id: 7, data: { parent: 0 } }],
    ["wp_post_create", { postType: "post", data: { date: after, dateGmt: before } }],
    ["wp_post_create", { postType: "post", data: { date: "2026-02-30T10:00:00" } }],
  ] as const)
    assert.equal((await client.callTool({ name, arguments: { client: "test", ...args } })).isError, true);
  assert.equal(mock.requests.length, count);
});

/** 验证全量导出保留过滤条件，新字段可直接用于批量更新。 */
test("Filtered exports round-trip tags, dates and page hierarchy", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "wp-native-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const postType of ["post", "page"]) {
    const outputFile = join(dir, postType + ".json");
    const date = "2026-01-01T12:00:00";
    const mock = mockClient(({ init }) =>
      init.method === "GET"
        ? jsonResponse(
            [{ id: 7, date, date_gmt: "2026-01-01T04:00:00", tags: [1], parent: 3, menu_order: 2 }],
            200,
            [1, 1],
          )
        : jsonResponse({ responses: [{ status: 200, body: { id: 7 } }] }),
    );
    const context = { resolveClientImpl: async () => mock.client, allowedLocalRoots: [dir] };
    await executeWpApiTool(
      "wp_post_query",
      { postType, operation: "list", slug: "demo", outputFile, exportOnly: true },
      context,
    );
    assert.equal(mock.requests[0].url.searchParams.get("slug"), "demo");
    assert.deepEqual(JSON.parse(await readFile(outputFile, "utf8")), [
      { id: 7, data: postType === "post" ? { date, tags: [1] } : { date, parent: 3, menuOrder: 2 } },
    ]);
    await executeWpApiTool("wp_post_update", { postType, jsonFile: outputFile }, context);
    const requests = requestBody(mock.requests[1]).requests as { body: unknown }[];
    assert.deepEqual(requests[0].body, postType === "post" ? { date, tags: [1] } : { date, parent: 3, menu_order: 2 });
  }
});
