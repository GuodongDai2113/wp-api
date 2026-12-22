import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { createWpApiMcpServer, executeWpApiTool } from "../../../build/src/mcp/index.js";

/** 连接真实 MCP 客户端与服务端，拦截 WordPress 请求并校验每次调用的目标。 */
async function connect(t, ...responses) {
  const requests = [];
  const wp = new WordPressClient({
    /** 保留真实的 SDK 参数编码。 */
    baseUrl: "https://example.test",
    /** 模拟认证，不读取本地保存的账号。 */
    authentication: { username: "agent", applicationPassword: "fixture" },
    /** 使用预先指定的响应，禁止网络访问。 */
    fetchImplementation: async (url, init) => {
      const data = responses[requests.length];
      requests.push({ url: new URL(url), method: init.method, body: init.body });
      assert.ok(data, "Unexpected HTTP request");
      return data instanceof Response ? data : Response.json(data);
    },
  });
  const server = createWpApiMcpServer({
    /** 未准备响应的用例必须在连接站点以前失败。 */
    resolveClientImpl: async ({ client }) => {
      assert.equal(client, "demo");
      if (!responses.length) assert.fail("Unexpected connection");
      return wp;
    },
  });
  const client = new Client({ name: "test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
    assert.equal(requests.length, responses.length);
  });
  await server.connect(right);
  await client.connect(left);
  /** 用标准协议执行一次成功调用，便于检查结构化结果。 */
  async function run(name, args) {
    const result = await client.callTool({ name, arguments: { client: "demo", ...args } });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return result.structuredContent.result;
  }
  return { client, requests, run };
}

/** 模拟 WordPress 集合分页头。 */
function page(items, total = 1, pages = 1) {
  return Response.json(items, { headers: { "X-WP-Total": String(total), "X-WP-TotalPages": String(pages) } });
}

test("全部工具只公开适用的参数，五类集合明确声明嵌套筛选条件", async (t) => {
  const { client } = await connect(t);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 20);
  for (const { name, inputSchema } of tools) {
    // 每个工具应能独立解析自身引用，不依赖工具目录顺序。
    JSON.stringify(inputSchema, (key, value) => {
      if (key === "$ref") {
        assert.match(value, /^#\//);
        const target = value
          .slice(2)
          .split("/")
          .reduce((node, part) => node?.[part.replaceAll("~1", "/").replaceAll("~0", "~")], inputSchema);
        assert.ok(target, name + " " + value);
      }
      return value;
    });
    const p = inputSchema.properties;
    const authenticated = !["wp_client_query", "wp_schema_query", "wp_route_query"].includes(name);
    assert.equal(inputSchema.required?.includes("client") ?? false, authenticated, name);
    assert.equal("siteUrl" in p, authenticated, name);
    assert.equal("find" in p, name.endsWith("_query"), name);
    if (p.find) assert.equal(p.find.additionalProperties, false);

    assert.equal(inputSchema.additionalProperties, false, name);
    assert.equal("detail" in p, false);
    assert.equal("full" in p, name.endsWith("_query"), name);
    if (p.full) assert.equal(p.full.type, "boolean");
    if (["wp_post_query", "wp_term_query", "wp_media_query", "wp_menu_query", "wp_packages_query"].includes(name)) {
      assert.equal(p.query.additionalProperties, false);
      assert.equal(p.query.properties.per_page.maximum, 100);
      assert.ok(!p.page && !p.search && !p.perPage);
    }
  }
});

test("文章翻页、完整结果和精确字段按声明生效", async (t) => {
  const post = { id: 8, meta: { flag: false }, title: { rendered: "题目" } };
  const { run, requests } = await connect(t, page([post], 3, 3), page([post]), post);
  const base = { operation: "list", postType: "post" };
  const result = await run("wp_post_query", {
    ...base,
    query: { page: 2, per_page: 1, author_exclude: [1, 2], orderby: "date" },
  });
  assert.equal(result.pagination.page, 2);
  assert.equal(result.pagination.nextPage, 3);
  assert.equal(result.items[0].meta, undefined);
  assert.equal(requests[0].url.searchParams.get("author_exclude"), "1,2");
  assert.equal(requests[0].url.searchParams.get("page"), "2");
  assert.deepEqual((await run("wp_post_query", { ...base, full: true })).items, [post]);
  assert.deepEqual(
    await run("wp_post_query", { operation: "get", postType: "post", id: 8, fields: ["meta.flag"], full: true }),
    { meta: { flag: false } },
  );
});

test("分类计数和媒体、菜单、插件列表按各自的接口编码筛选参数", async (t) => {
  const { run, requests } = await connect(
    t,
    page([{ id: 2 }], 21, 21),
    page([{ id: 8 }]),
    page([{ id: 3, name: "主菜单" }]),
    [{ plugin: "a" }, { plugin: "b" }],
  );
  const count = await run("wp_term_query", {
    operation: "count",
    taxonomy: "category",
    query: { hide_empty: false, per_page: 10 },
  });
  assert.equal(count.totalPages, 3);
  assert.equal(requests[0].url.searchParams.get("hide_empty"), "false");
  await run("wp_media_query", {
    operation: "list",
    query: { media_type: "image", mime_type: "image/png", per_page: 2 },
  });
  assert.equal(requests[1].url.searchParams.get("mime_type"), "image/png");
  await run("wp_menu_query", { operation: "list", query: { search: "主", per_page: 3 } });
  assert.equal(requests[2].url.searchParams.get("per_page"), "3");
  const plugins = await run("wp_packages_query", {
    operation: "list",
    packageType: "plugin",
    query: { page: 2, per_page: 1 },
  });
  assert.equal(plugins.items[0].plugin, "b");
});

test("媒体读写和批量删除均使用统一编号，永久删除须显式确认", async (t) => {
  const { run, requests } = await connect(t, { id: 7 }, { id: 7 }, { deleted: true, previous: { id: 7 } });
  await run("wp_media_query", { operation: "get", id: 7 });
  await run("wp_media_update", { items: [{ id: 7, data: { altText: "说明" } }] });
  const result = await run("wp_media_delete", { ids: [7], force: true });
  assert.equal(result.succeeded, 1);
  assert.equal(JSON.parse(requests[1].body).alt_text, "说明");
  assert.equal(requests[2].method, "DELETE");
});

test("旧字段、误拼筛选和冲突操作在连接前拒绝，直接调用遵循同一契约", async (t) => {
  const { client } = await connect(t);
  for (const [name, args] of [
    ["wp_post_query", { postType: "post", operation: "list", search: "old" }],
    ["wp_term_query", { taxonomy: "category", operation: "list", query: { hideEmpty: false } }],
    ["wp_post_query", { postType: "post", operation: "get", id: 1, query: { search: "abc" } }],
    ["wp_post_query", { postType: "post", operation: "count", query: { page: 2 } }],
    ["wp_menu_query", { operation: "get", id: 1, detail: "full" }],
    ["wp_media_delete", { mediaId: 1, force: true }],
    ["wp_media_delete", { id: 1, ids: [2], force: true }],
    ["wp_post_upsert", { postType: "post", operation: "update", data: { title: "无编号" } }],
    [
      "wp_post_upsert",
      { postType: "post", operation: "create", data: { title: "A" }, items: [{ data: { title: "B" } }] },
    ],
    ["wp_media_delete", { id: 1 }],
    ["wp_media_update", { items: [{ data: { title: "缺少编号" } }] }],
    ["wp_media_query", { operation: "list", query: { include: [] } }],
    ["wp_post_query", { postType: "post", operation: "count", find: { text: "x" } }],
    ["wp_settings_query", { find: { text: "x", paths: ["/bad~2"] } }],
    ["wp_settings_query", { find: { text: "x", limit: 201 } }],
    ["wp_settings_query", { find: { text: "x", unknown: true } }],
  ]) {
    const input = { client: "demo", ...args };
    const result = await client.callTool({ name, arguments: input });
    assert.ok(result.isError, name);
    assert.doesNotMatch(JSON.stringify(result.content), /Unexpected connection/);
    await assert.rejects(
      executeWpApiTool(name, input, { resolveClientImpl: async () => assert.fail("Unexpected connection") }),
      (error) => !error.message.includes("Unexpected connection"),
    );
  }
});

test("软件包概览保留标识和版本，完整模式、详情和查找仍能访问说明", async (t) => {
  const plugin = { plugin: "demo/main", name: "Demo", version: "1", status: "active" };
  const theme = {
    stylesheet: "child",
    template: "parent",
    name: { rendered: "Child" },
    version: "2",
    status: "inactive",
  };
  const entry = { ...plugin, description: { rendered: "needle" } };
  const { run } = await connect(t, [entry], [{ ...theme, description: { rendered: "说明" } }], [entry], entry, [entry]);
  const base = { operation: "list", packageType: "plugin" };
  assert.deepEqual((await run("wp_packages_query", base)).items, [plugin]);
  assert.deepEqual((await run("wp_packages_query", { ...base, packageType: "theme" })).items, [theme]);
  assert.deepEqual((await run("wp_packages_query", { ...base, full: true })).items, [entry]);
  assert.deepEqual(
    await run("wp_packages_query", { packageType: "plugin", operation: "get", package: plugin.plugin }),
    entry,
  );
  assert.equal((await run("wp_packages_query", { ...base, find: { text: "needle" } })).total, 1);
});

test("资源与媒体默认每页十条，媒体概览保留尺寸并允许显式读取被省略字段", async (t) => {
  const image = { id: 8, source_url: "photo.jpg", media_details: { width: 640, height: 480 } };
  const row = {
    ...image,
    slug: "photo",
    modified: "2026",
    media_details: { ...image.media_details, sizes: {}, file: "photo.jpg" },
  };
  const { run, requests } = await connect(t, page([row]), page([row]), page([{ id: 1 }]), page([{ id: 1 }], 21, 21));
  const base = { operation: "list" };
  assert.deepEqual((await run("wp_media_query", base)).items, [image]);
  assert.deepEqual((await run("wp_media_query", { ...base, fields: ["slug"], query: { per_page: 30 } })).items, [
    { slug: "photo" },
  ]);
  await run("wp_post_query", { ...base, postType: "post" });
  const count = await run("wp_term_query", { operation: "count", taxonomy: "category" });
  assert.equal(count.totalPages, 3);
  assert.deepEqual(
    requests.map((r) => r.url.searchParams.get("per_page")),
    ["10", "30", "10", "1"],
  );
});

test("公共查找按 JSON Pointer 限定子树，路径重叠不重复计数，空路径搜索全部", async (t) => {
  const settings = { data: [{ "key/part~": "match MATCH" }], other: "match" };
  const { run } = await connect(t, settings, settings, settings);
  const path = "/data/0/key~1part~0";
  const scoped = await run("wp_settings_query", {
    find: { text: "match", paths: [path, "/data/0"], limit: 1, context: 0 },
  });
  assert.equal(scoped.total, 2);
  assert.equal(scoped.nextOffset, 1);
  assert.equal(scoped.matches[0].path, path);
  assert.equal(scoped.matches[0].snippet, "match");
  const root = await run("wp_settings_query", { find: { text: "match", paths: [""], caseSensitive: true } });
  assert.equal(root.total, 2);
  const missing = await run("wp_settings_query", { find: { text: "match", paths: ["/data/01"] } });
  assert.equal(missing.total, 0);
});

test("取消 MCP 调用只中断本次 SDK 请求，后续匿名路由查询仍可执行", { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  const host = new AbortController();
  const server = createWpApiMcpServer({
    signal: host.signal,
    fetchImpl: async (url, init) => {
      if (new URL(url).hostname === "next.test") return Response.json({ routes: {} });
      started.resolve();
      return new Promise((_, reject) => {
        init.signal.addEventListener(
          "abort",
          () => {
            cancelled.resolve();
            reject(init.signal.reason);
          },
          { once: true },
        );
      });
    },
  });
  const client = new Client({ name: "test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    host.abort();
    await client.close();
    await server.close();
  });
  await server.connect(right);
  await client.connect(left);
  const controller = new AbortController();
  const query = (domain) => ({ name: "wp_route_query", arguments: { domain, full: true } });
  const request = client.callTool(query("example.test"), undefined, { signal: controller.signal });
  await started.promise;
  controller.abort();
  await assert.rejects(request);
  await cancelled.promise;
  assert.equal(host.signal.aborted, false);
  const next = await client.callTool(query("next.test"));
  assert.equal(next.structuredContent.result.domain, "next.test");
});

test("Public extension API scopes registered resources, rejects collisions and snapshots tools", async () => {
  const { registerWpApiExtension, WP_API_TOOL_NAMES, executeWpApiTool } = await import("@jellydai/wp-api/mcp");
  const { registerPostType, registerTaxonomy, getResourceConfig } = await import("@jellydai/wp-api/services");
  const original = [...WP_API_TOOL_NAMES];
  const definition = {
    /** 独立测试扩展的标识。 */ name: "library",
    /** 使用真实 SDK 注册资源。 */ setup() {
      registerPostType("book", { /** 自定义集合地址。 */ restBase: "books" });
      registerTaxonomy("genre", "book");
    },
    /** 只读取本地注册信息。 */ tools: [
      {
        /** 查询工具名。 */ name: "wp_library_query",
        /** 工具标题。 */ title: "Library",
        /** 说明工具用途。 */ description: "Look up a registered resource.",
        /** 无写入行为。 */ annotations: { /** 只读提示。 */ readOnlyHint: true },
        /** 不连接远端。 */ connection: "local",
        /** 使用可见资源枚举。 */ inputSchema: ({ resourceSchema }) => ({
          /** 原生资源标识。 */ resource: resourceSchema,
        }),
        /** 返回本地路由。 */ handler: ({ resource }) => getResourceConfig(resource).route,
      },
    ],
  };
  assert.throws(
    () =>
      registerWpApiExtension({
        /** 用于验证同步约束的扩展名。 */ name: "delayed",
        /** 不允许在异步操作后继续注册。 */ async setup() {},
      }),
    /synchronous/,
  );
  assert.throws(
    () =>
      registerWpApiExtension({
        /** 外层扩展名。 */ name: "nested",
        /** 验证嵌套装配不会覆盖工具快照。 */ setup() {
          registerWpApiExtension(definition);
        },
      }),
    /Nested/,
  );
  registerWpApiExtension(definition);
  assert.equal(await executeWpApiTool("wp_library_query", { resource: "book" }), "books");
  assert.equal(await executeWpApiTool("wp_library_query", { resource: "genre" }), "genre");
  await assert.rejects(executeWpApiTool("wp_library_query", { resource: "book" }, { extensions: [] }), /disabled/);
  assert.throws(() => registerWpApiExtension(definition), /duplicate extension/);
  assert.throws(() => registerWpApiExtension({ ...definition, name: "collision" }), /Duplicate MCP tool/);
  assert.deepEqual((await import("@jellydai/wp-api/mcp")).WP_API_TOOL_NAMES, [...original, "wp_library_query"]);
});
