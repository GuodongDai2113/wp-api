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
        /** 额外注册独立的地区分类法。 */
        taxonomies: { region: "regions" },
      },
      /** 省略原生标识时默认使用注册键。 */
      genre: {
        /** 分类项资源类型。 */
        type: "taxonomy",
        /** 分类法对应的 REST 路径。 */
        route: "genres",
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
      for (const action of ["query", "upsert", "delete"]) {
        const props = list.find((tool) => tool.name === `wp_${family}_${action}`)?.inputSchema.properties;
        assert.ok(props && !("target" in props));
        const expected = post ? ["post", "page"] : ["category", "post_tag"];
        if (client === enabled) expected.push(post ? "book" : "genre");
        assert.deepEqual((props[post ? "postType" : "taxonomy"] as { enum: string[] }).enum, expected);
        if (action === "delete") assert.equal("force" in props, post);
        if (action === "query") {
          assert.equal("status" in props, post);
          assert.equal("hideEmpty" in props, !post);
        }
      }
    }
  }
  for (const [name, args] of [
    ["wp_post_upsert", { operation: "create", postType: "book", data: { name: "Invalid" } }],
    ["wp_term_upsert", { operation: "update", taxonomy: "genre", id: 7, data: { title: "Invalid" } }],
    ["wp_term_delete", { taxonomy: "genre", id: 7, force: false }],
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
    const data = post ? { title: "Test", categories: [5], taxonomies: { region: [2] } } : { name: "History" };
    for (const [action, args] of [
      ["query", { operation: "list" }],
      ["create", { operation: "create", data }],
      ["update", { operation: "update", id: 7, data }],
      ["delete", { id: 7 }],
    ] as const) {
      const result = await enabled.callTool({
        name: `wp_${family}_${action === "create" || action === "update" ? "upsert" : action}`,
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
      if (action === "delete") assert.equal(request.url.searchParams.get("force"), String(!post));
      if (post && action === "query") assert.match(request.url.searchParams.get("_fields")!, /genres/);
      if (post && action === "create") {
        assert.deepEqual(requestBody(request).genres, [5]);
        assert.deepEqual(requestBody(request).regions, [2]);
      }
    }
  }
});

/** 通过真实 MCP 参数解析验证只读目录、筛选和写入，所有远程请求由测试连接接收。 */
test("Registry, post filters, tag CRUD and page fields pass through the MCP protocol", async (t) => {
  const mock = mockClient(({ url, init }) => {
    if (init.method === "DELETE") return jsonResponse({ deleted: true, previous: { id: 7 } });
    if (init.method === "GET" && /\/(posts|pages|categories|tags)$/.test(url.pathname))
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
  const pages = await call(
    "wp_post_query",
    {
      operation: "list",
      postType: "page",
      parent: 9,
      parentExclude: [5],
      authorExclude: [3],
      status: ["publish", "draft"],
      modifiedAfter: after,
      modifiedBefore: before,
    },
    "pages",
  );
  for (const [key, value] of Object.entries({
    parent: "9",
    parent_exclude: "5",
    author_exclude: "3",
    status: "publish,draft",
    modified_after: after,
    modified_before: before,
    per_page: "20",
  }))
    assert.equal(pages.url.searchParams.get(key), value);
  const terms = await call(
    "wp_term_query",
    { operation: "list", taxonomy: "category", orderBy: "count", order: "desc", exclude: [1], post: 7 },
    "categories",
  );
  for (const [key, value] of Object.entries({ orderby: "count", order: "desc", exclude: "1", post: "7" }))
    assert.equal(terms.url.searchParams.get(key), value);
  const mapped = await call(
    "wp_post_query",
    { operation: "list", postType: "post", taxonomies: { category: [2], post_tag: [3] } },
    "posts",
  );
  assert.equal(mapped.url.searchParams.get("categories"), "2");
  assert.equal(mapped.url.searchParams.get("tags"), "3");
  const post = await call(
    "wp_post_upsert",
    { operation: "create", postType: "post", data: { dateGmt: after, tags: [], title: "A" } },
    "posts",
  );
  assert.deepEqual(requestBody(post), { date_gmt: after, tags: [], title: "A" });
  const page = await call(
    "wp_post_upsert",
    { operation: "update", postType: "page", id: 7, data: { parent: 0, menuOrder: 0, date: "2026-01-01T09:00:00" } },
    "pages/7",
  );
  assert.deepEqual(requestBody(page), { parent: 0, menu_order: 0, date: "2026-01-01T09:00:00" });
  const taxonomy = "post_tag";
  const tags = await call("wp_term_query", { taxonomy, operation: "list", slug: "guides" }, "tags");
  assert.equal(tags.url.searchParams.get("slug"), "guides");
  await call("wp_term_upsert", { operation: "create", taxonomy, data: { name: "Guides" } }, "tags");
  await call("wp_term_upsert", { operation: "update", taxonomy, id: 7, data: { slug: "news" } }, "tags/7");
  const deletedTag = await call("wp_term_delete", { taxonomy, id: 7 }, "tags/7");
  assert.equal(deletedTag.url.searchParams.get("force"), "true");
  for (const target of ["menu", "item"]) {
    const deletion = await call("wp_menu_delete", { target, id: 7 }, target === "menu" ? "menus/7" : "menu-items/7");
    assert.equal(deletion.url.searchParams.get("force"), "true");
  }
  await call("wp_menu_upsert", { target: "menu", operation: "create", data: { name: "Primary" } }, "menus");
  await call("wp_menu_upsert", { target: "menu", operation: "update", id: 7, data: { name: "Secondary" } }, "menus/7");
  await call("wp_menu_upsert", { operation: "update", target: "item", id: 7, data: { title: "Home" } }, "menu-items/7");
  const count = mock.requests.length;
  for (const [name, args] of [
    ["wp_menu_upsert", { target: "menu", data: { name: "Missing operation" } }],
    ["wp_post_upsert", { operation: "create", postType: "post", id: 7, data: { title: "Duplicate" } }],
    ["wp_term_upsert", { operation: "update", taxonomy, data: { name: "Missing ID" } }],
    ["wp_menu_upsert", { target: "menu", operation: "create", id: 7, data: { name: "Unexpected ID" } }],
    ["wp_post_query", { postType: "page", operation: "list", parrent: 9 }],
    ["wp_post_query", { postType: "post", operation: "list", include: [] }],
    ["wp_post_query", { postType: "post", operation: "list", taxonomies: { category: [] } }],
    [
      "wp_post_upsert",
      { postType: "post", operation: "update", id: 7, data: { taxonomies: { category: [3] }, categories: [5] } },
    ],
    ["wp_post_upsert", { postType: "post", operation: "update", id: 7, data: { taxonomies: { unknown: [3] } } }],
    ["wp_term_upsert", { taxonomy, operation: "create", data: { slug: "missing" } }],
    [
      "wp_term_upsert",
      { taxonomy, operation: "create", items: [{ data: { name: "First" } }, { data: { name: " " } }] },
    ],
    ["wp_registry_query", { resource: "statuses", operation: "get" }],
    ["wp_registry_query", { resource: "postTypes", operation: "list", name: "post" }],
    ["wp_post_query", { postType: "post", operation: "get", id: 7, slug: "a" }],
    ["wp_post_query", { postType: "page", operation: "count", tags: [1] }],
    ["wp_term_query", { taxonomy, operation: "list", parent: 0 }],
    ["wp_term_upsert", { operation: "create", taxonomy, data: { name: "X", parent: 1 } }],
    ["wp_post_upsert", { operation: "update", postType: "post", id: 7, data: { parent: 0 } }],
    ["wp_post_upsert", { operation: "create", postType: "post", data: { date: after, dateGmt: before } }],
    ["wp_post_upsert", { operation: "create", postType: "post", data: { date: "2026-02-30T10:00:00" } }],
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
    const mock = mockClient(({ init, url }) =>
      url.pathname.endsWith("/pages/3")
        ? jsonResponse({ id: 3, parent: 0 })
        : init.method === "GET"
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
    await executeWpApiTool("wp_post_upsert", { operation: "update", postType, jsonFile: outputFile }, context);
    const requests = requestBody(mock.requests.at(-1)!).requests as { path: string; body: unknown }[];
    const collection = postType === "post" ? "/wp/v2/posts" : "/wp/v2/pages";
    assert.equal(requests[0].path.split("?")[0], collection + "/7");
    // 同一份导出文件用于创建时，来源编号不得改变目标路由。
    await executeWpApiTool("wp_post_upsert", { operation: "create", postType, jsonFile: outputFile }, context);
    const creates = requestBody(mock.requests.at(-1)!).requests as { path: string }[];
    assert.equal(creates[0].path.split("?")[0], collection);
    assert.deepEqual(requests[0].body, postType === "post" ? { date, tags: [1] } : { date, parent: 3, menu_order: 2 });
  }
});

/** 验证内联批处理的目标路由、分块、统一数据、逐项数据和执行前校验。 */
test("Inline batches validate all targets before sending and preserve per-item outcomes", async (t) => {
  const mock = mockClient((request) => {
    const requests = requestBody(request).requests as { path: string }[];
    return jsonResponse({
      responses: requests.map(({ path }) => {
        const id = Number(path.split("?")[0].split("/").at(-1)) || 90;
        return id === 99 ? { status: 403, body: { code: "denied", message: "Denied" } } : { status: 200, body: { id } };
      }),
    });
  });
  const server = createWpApiMcpServer({ extensions: [], resolveClientImpl: async () => mock.client });
  const client = new Client({ name: "batch-input", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(left);
  await client.connect(right);
  /** 按工具族补齐目标参数，所有写入均发送至内存模拟连接。 */
  function call(name: string, input: Record<string, unknown>) {
    const target = name.startsWith("wp_post")
      ? { postType: "post" }
      : name.startsWith("wp_term")
        ? { taxonomy: "category" }
        : { target: "menu" };
    return client.callTool({ name, arguments: { client: "test", ...target, ...input } });
  }
  const ids = [7, 8];
  const data = { title: "Shared" };
  const items = [
    { id: 7, data },
    { id: 8, data: { title: "Other" } },
  ];
  for (const [name, input] of [
    ["wp_post_delete", { ids: [] }],
    ["wp_post_delete", { id: 7, ids }],
    ["wp_post_delete", { id: 7, jsonFile: "legacy.json" }],
    ["wp_post_delete", { ids: [1, 1] }],
    ["wp_post_delete", { ids: [1, -2] }],
    ["wp_term_delete", { ids, force: true }],
    ["wp_menu_delete", { ids, force: true }],
    ["wp_menu_delete", { target: "item", ids, force: false }],
    ["wp_menu_delete", { ids: [1, 1] }],
    ["wp_menu_delete", { ids: Array.from({ length: 101 }, (_, i) => i + 1) }],
    ["wp_post_upsert", { operation: "update", ids, items, data }],
    ["wp_post_upsert", { operation: "update", ids: [7, 7], data }],
    ["wp_post_upsert", { operation: "update", id: 1, ids, data }],
    ["wp_post_upsert", { operation: "update", items: [items[0], { data }] }],
    ["wp_post_upsert", { operation: "create", ids, data }],
    ["wp_post_upsert", { operation: "create", items: [{ data }, { data: { contentFile: "unsafe.html" } }] }],
    ["wp_term_upsert", { operation: "update", ids }],
    [
      "wp_menu_upsert",
      { operation: "create", items: [{ data: { name: "Good" } }, { data: { slug: "missing-name" } }] },
    ],
  ] as const) {
    assert.equal((await call(name, input)).isError, true, JSON.stringify(input));
  }
  assert.equal(mock.requests.length, 0);
  /** 提取最后一次提交的子请求，用于核查实际的目标和写入内容。 */
  function lastBatch() {
    return requestBody(mock.requests.at(-1)!).requests as { path: string; method: string; body: unknown }[];
  }
  for (const [family, target, fields] of [
    ["post", "posts", data],
    ["term", "categories", { name: "Updated" }],
    ["menu", "menus", { name: "Updated" }],
  ] as const) {
    const write = await call(`wp_${family}_upsert`, { operation: "update", ids, data: fields });
    assert.ok(!write.isError, JSON.stringify(write.content));
    assert.deepEqual(
      lastBatch().map((entry) => entry.body),
      [fields, fields],
    );
    const deletion = await call(`wp_${family}_delete`, {
      ids,
    });
    assert.ok(!deletion.isError, JSON.stringify(deletion.content));
    assert.deepEqual(
      lastBatch().map((entry) => entry.path.split("?")[0]),
      ids.map((id) => `/wp/v2/${target}/${id}`),
    );
    assert.ok(lastBatch().every((entry) => entry.method === "DELETE"));
    for (const entry of lastBatch())
      assert.equal(new URLSearchParams(entry.path.split("?")[1]).get("force"), String(family !== "post"));
  }
  assert.ok(!(await call("wp_menu_delete", { target: "item", ids })).isError);
  for (const entry of lastBatch()) {
    assert.match(entry.path, /^\/wp\/v2\/menu-items\//);
    assert.equal(new URLSearchParams(entry.path.split("?")[1]).get("force"), "true");
  }
  assert.ok(!(await call("wp_post_upsert", { operation: "update", items })).isError);
  assert.deepEqual(
    lastBatch().map((entry) => entry.body),
    items.map((entry) => entry.data),
  );
  assert.ok(
    !(await call("wp_term_upsert", { operation: "create", items: [{ id: 7, data: { name: "New" } }] })).isError,
  );
  assert.equal(lastBatch()[0].path.split("?")[0], "/wp/v2/categories");
  assert.ok(!(await call("wp_menu_upsert", { operation: "update", target: "item", items })).isError);
  assert.equal(lastBatch()[0].path.split("?")[0], "/wp/v2/menu-items/7");
  const before = mock.requests.length;
  assert.ok(!(await call("wp_post_delete", { ids: Array.from({ length: 100 }, (_, i) => i + 100) })).isError);
  assert.equal(mock.requests.length - before, 4);
  const partial = await call("wp_post_delete", { ids: [1, 99] });
  assert.equal(partial.isError, true);
  assert.equal((partial.structuredContent as { result: { failed: number } }).result.failed, 1);
});
