import assert from "node:assert/strict";
import test from "node:test";
import { WordPressClient, type RestRequester } from "../../core/index.js";
import { createWordPress, executeWordPressBatch, WP_Post, WP_Term } from "../../includes/index.js";

/** 使用两个公共入口模拟独立项目，不加载业务服务、MCP 或本地账号。 */
test("站点 REST 操作始终按接收方注册表解析复制的资源标识", async () => {
  const calls: string[] = [];
  const client = new WordPressClient({
    /** 测试站点的子目录地址。 */
    baseUrl: "https://example.test/site",
    /** 记录最终路由，返回包含自定义字段的实体。 */
    fetchImplementation: async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push(init?.method + " " + path);
      const entity = { id: 7, plugin_value: 42 };
      return init?.method === "GET" && !path.endsWith("/7")
        ? Response.json([entity], { headers: { "X-WP-Total": "1", "X-WP-TotalPages": "1" } })
        : Response.json(entity);
    },
  });
  const requester: RestRequester = {
    /** 仅提供请求能力，验证站点实例无需依赖完整客户端。 */
    request: client.request.bind(client),
  };
  const a = createWordPress(requester);
  const b = createWordPress(requester);
  const post = a.get_post_type_object("post");
  assert.ok(post);
  post.rest_base = "articles";
  const copied = { ...a.rest.resolve("post", "post") };
  assert.equal(a.rest.getConfig(copied).route, "articles");
  assert.equal(b.rest.getConfig(copied).route, "posts");
  assert.equal(createWordPress(requester, a.registry).rest.getConfig(copied).route, "articles");
  const type = a.register_post_type("book", { show_in_rest: true, rest_base: "books" });
  const target = structuredClone(a.rest.resolve("post", "book"));
  assert.throws(() => b.rest.getConfig(target), /Unknown/);
  b.register_post_type("book", { show_in_rest: true, rest_base: "library" });
  assert.equal(b.rest.getConfig(target).route, "library");
  type.rest_base = "volumes";
  assert.equal(a.rest.getConfig({ ...target }).route, "volumes");
  assert.equal((await a.rest.get({ target, id: 7 })).plugin_value, 42);
  await b.rest.list({ target });
  await a.rest.create({ target, data: { post_title: "书" } });
  await a.rest.update({ target, id: 7, data: { post_title: "新书" } });
  await b.rest.delete({ target, id: 7 });
  assert.deepEqual(calls, [
    "GET /site/wp-json/wp/v2/volumes/7",
    "GET /site/wp-json/wp/v2/library",
    "POST /site/wp-json/wp/v2/volumes",
    "POST /site/wp-json/wp/v2/volumes/7",
    "DELETE /site/wp-json/wp/v2/library/7",
  ]);
  type.show_in_rest = false;
  await assert.rejects(a.rest.get({ target, id: 7 }), /Unknown/);
  assert.equal(calls.length, 5);
});

/** 通过原生对象接口覆盖文章、分类项的读写和批处理。 */
test("独立客户端支持原生操作和批量请求", async () => {
  const client = new WordPressClient({
    /** 当前测试使用的虚拟站点。 */
    baseUrl: "https://example.test",
    /** 按 REST 路径模拟单项、列表和批量响应。 */
    fetchImplementation: async (url, init) => {
      const path = new URL(String(url)).pathname;
      const entity = { id: 7, title: { raw: "文章" }, name: "分类" };
      if (path.endsWith("/batch/v1")) return Response.json({ responses: [{ status: 201, body: entity }] });
      return init?.method === "GET" && !path.endsWith("/7")
        ? Response.json([entity], { headers: { "X-WP-Total": "1", "X-WP-TotalPages": "1" } })
        : Response.json(entity);
    },
  });
  const wp = createWordPress(client);
  assert.ok((await wp.wp_insert_post({ post_title: "文章" })) instanceof WP_Post);
  assert.equal((await wp.wp_update_post({ ID: 7, post_title: "文章" })).ID, 7);
  assert.equal((await wp.get_post(7)).post_title, "文章");
  assert.equal((await wp.get_posts()).items.length, 1);
  await wp.wp_delete_post(7);
  assert.ok((await wp.wp_insert_term({ name: "分类" })) instanceof WP_Term);
  assert.equal((await wp.wp_update_term({ term_id: 7, name: "分类" })).term_id, 7);
  assert.equal((await wp.get_term(7)).name, "分类");
  assert.equal((await wp.get_terms()).items.length, 1);
  await wp.wp_delete_term(7);
  const results = await executeWordPressBatch(
    client,
    [{ request: { method: "POST", path: "wp/v2/posts", body: { title: "文章" } } }],
    "posts",
    (body) => body.id === 7,
    { requestBytes: 1024, totalBytes: 1024 },
  );
  assert.equal(results[0].state, "succeeded");
});
