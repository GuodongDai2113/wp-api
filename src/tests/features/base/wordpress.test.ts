import { businessRegistry } from "../../../features/base/resources/definitions.js";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { WP_Post, WP_Term, createWordPressRegistry } from "../../../includes/index.js";
import { registerExtensionDefinitions } from "../../../features/base/extension-scope.js";
import { withExtensionScope } from "../../../features/base/schema/tool-scope.js";
import { postFromRest, termFromRest } from "../../../includes/index.js";
import { createWordPress } from "../../../features/base/resources/wordpress.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

/** 只导出时不发预览请求，使用编辑上下文和相同的筛选条件。 */
test("概览不会裁剪可回导数据", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-support-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const outputFile = join(directory, "posts.json");
  const { client, requests } = mockClient(() =>
    jsonResponse([{ id: 8, content: { raw: "原文", rendered: "渲染" } }], 200, [1, 1]),
  );
  const result = await createWordPress(client).query("post", "post", {
    operation: "list",
    query: { author: 3 },
    exportOnly: true,
    outputFile,
    full: false,
  });
  assert.ok("exportOnly" in result && result.exportOnly);
  assert.equal(requests.length, 1);
  const params = requests[0].url.searchParams;
  assert.equal(params.get("context"), "edit");
  assert.equal(params.get("author"), "3");
  assert.equal(params.has("_fields"), false);
  assert.equal(JSON.parse(await readFile(outputFile, "utf8"))[0].data.content, "原文");
});

/** 混合成功和失败的批次必须保留输入顺序及失败目标。 */
test("同值批量更新保留每项编号和失败状态", async () => {
  const { client, requests } = mockClient(() =>
    jsonResponse(
      {
        responses: [
          { status: 200, body: { id: 7 }, headers: {} },
          { status: 403, body: { code: "rest_forbidden", message: "拒绝" }, headers: {} },
        ],
      },
      207,
    ),
  );
  const result = await createWordPress(client).write("post", "post", {
    operation: "update",
    ids: [7, 9],
    data: { title: "共享标题" },
  });
  assert.equal(requests.length, 1);
  assert.equal(result.failed, 1);
  assert.ok(Array.isArray(result.items));
  assert.equal(result.items[0].success, true);
  assert.equal(result.items[1].id, 9);
  assert.equal(result.items[1].success, false);
});

/** 检查原始空值、渲染回退、附件关系和分类法编号。 */
test("REST 实体按核心字段转换并拒绝无编号的投影", () => {
  const post = postFromRest(
    {
      id: 2,
      title: { raw: "", rendered: "标题" },
      date: "2026-12-16T12:00:00",
      description: { rendered: "介绍" },
      post: 9,
      author: 4,
    },
    "attachment",
  );
  assert.ok(post instanceof WP_Post);
  assert.equal(post.post_title, "");
  assert.equal(post.post_date, "2026-12-16 12:00:00");
  assert.equal(post.post_author, "4");
  assert.equal(post.post_parent, 9);
  assert.equal(post.post_content, "介绍");
  assert.equal(termFromRest({ id: 2, term_taxonomy_id: 5 }).term_taxonomy_id, 5);
  assert.throws(() => postFromRest({}), /post.id/);
  assert.throws(() => termFromRest({ id: 0 }), /term.id/);
});

/** 检查原生查询和详情最终使用的请求参数及模型。 */
test("原生文章与分类查询返回一页核心对象", async () => {
  const { client, requests } = mockClient(({ url }) =>
    url.pathname.endsWith("/8")
      ? jsonResponse({ id: 8 })
      : jsonResponse([{ id: 7, title: { rendered: "标题" } }], 200, [11, 2]),
  );
  const wp = createWordPress(client);
  const posts = await wp.get_posts({
    s: "书",
    paged: 2,
    posts_per_page: 10,
    author: "1,3",
    order: "DESC",
    orderby: "ID",
    category__in: [3],
  });
  assert.ok(posts.items[0] instanceof WP_Post);
  assert.equal(posts.items[0].post_title, "标题");
  assert.deepEqual(posts.pagination, { total: 11, totalPages: 2 });
  assert.deepEqual(Object.fromEntries(requests[0].url.searchParams), {
    search: "书",
    page: "2",
    per_page: "10",
    author: "1,3",
    order: "desc",
    orderby: "id",
    categories: "3",
  });
  const terms = await wp.get_terms({ hide_empty: false, parent: 0, number: "5", object_ids: [7] });
  assert.ok(terms.items[0] instanceof WP_Term);
  assert.equal(requests[1].url.searchParams.get("parent"), "0");
  assert.equal(requests[1].url.searchParams.get("hide_empty"), "false");
  assert.equal(requests[1].url.searchParams.get("post"), "7");
  assert.equal((await wp.get_post(8, "page", "edit")).post_type, "page");
  assert.equal(requests[2].url.searchParams.get("context"), "edit");
  assert.equal((await wp.get_term(8, "post_tag")).taxonomy, "post_tag");
});

/** 检查集合筛选、默认概览和完整返回，并检查计数最小请求。 */
test("查询只接受嵌套筛选，显式字段优先，计数只读取编号", async () => {
  const row = { id: 1, title: { rendered: "标题" }, meta: { key: "值", other: 0 } };
  const { client, requests } = mockClient(() => jsonResponse([row], 200, [21, 3]));
  const wp = createWordPress(client);
  const a = await wp.query("post", "post", {
    operation: "list",
    query: { author: 1, orderby: "date", per_page: 10 },
    full: true,
  });
  assert.deepEqual(a, { items: [row], pagination: { total: 21, totalPages: 3 } });
  assert.equal(requests[0].url.searchParams.get("per_page"), "10");
  assert.equal(requests[0].url.searchParams.get("orderby"), "date");
  assert.equal(requests[0].url.searchParams.has("_fields"), false);
  const overview = await wp.query("post", "post", { operation: "list" });
  assert.deepEqual(overview, { items: [{ id: 1, title: row.title }], pagination: { total: 21, totalPages: 3 } });
  const selected = await wp.query("post", "post", { operation: "list", full: true, fields: ["meta.key"] });
  assert.deepEqual(selected, { items: [{ meta: { key: "值" } }], pagination: { total: 21, totalPages: 3 } });
  const count = await wp.query("post", "post", { operation: "count", query: { per_page: 10, author: 1 } });
  assert.equal("totalPages" in count && count.totalPages, 3);
  assert.deepEqual(Object.fromEntries(requests[3].url.searchParams), {
    author: "1",
    page: "1",
    per_page: "1",
    _fields: "id",
  });
});

/** 确认每次调用都在当前扩展作用域内解析自定义路由。 */
test("原生分类条件与 REST 自定义分类字段映射至同一路由", async () => {
  const registry = businessRegistry;
  registerExtensionDefinitions("library", () => {
    registry.register_post_type("book", { show_in_rest: true, rest_base: "books" });
    registry.register_taxonomy("genre", "book", { show_in_rest: true, rest_base: "genres" });
  });
  const { client, requests } = mockClient(() => jsonResponse([{ id: 2 }], 200, [1, 1]));
  const wp = createWordPress(client);
  await withExtensionScope(
    ["library"],
    () => true,
    async () => {
      await assert.rejects(
        createWordPress(client, createWordPressRegistry()).get_posts({ post_type: "book" }),
        /Unknown/,
      );
      const result = await wp.get_posts({
        post_type: "book",
        posts_per_page: 20,
        tax_query: [{ taxonomy: "genre", terms: [4, 5] }],
      });
      assert.equal(result.items[0].post_type, "book");
      await wp.query("post", "book", { operation: "list", full: true, query: { genres: [4, 5] } });
      assert.equal(requests[0].url.href, requests[1].url.href);
      assert.equal(requests[0].url.searchParams.get("genres"), "4,5");
    },
  );
  await withExtensionScope(
    [],
    () => true,
    () => assert.rejects(wp.get_post(1, "book"), /Unknown/),
  );
  assert.equal(requests.length, 2);
});

/** 验证不支持的条件、危险覆盖和相互冲突的选项均在联网前失败。 */
test("非法查询不会发送请求", async () => {
  const { client, requests } = mockClient(() => jsonResponse([]));
  const wp = createWordPress(client);
  for (const query of [
    { hide_empty: false },
    { include: [] },
    { _fields: "title" },
    { rest_route: "foo" },
    { client: "demo" },
    { categories: [] },
    { page: 0 },
    { per_page: 101 },
    { perPage: 10 },
    { orderBy: "date" },
  ]) {
    await assert.rejects(wp.query("post", "post", { operation: "list", query }), /query\./);
  }
  // @ts-expect-error 旧版顶层筛选和详情参数必须在请求前拒绝。
  await assert.rejects(wp.query("post", "post", { operation: "list", query: {}, author: 1 }), /author/);
  // @ts-expect-error 旧版顶层筛选和详情参数必须在请求前拒绝。
  await assert.rejects(wp.query("post", "post", { operation: "get", id: 1, full: false, detail: "full" }), /detail/);
  await assert.rejects(wp.query("taxonomy", "post_tag", { operation: "list", query: { parent: 0 } }), /query.parent/);
  await assert.rejects(wp.get_posts({ posts_per_page: -1 }), /Unpaged/);
  await assert.rejects(
    wp.get_posts({ tax_query: [{ taxonomy: "category", terms: 2, operator: "NOT IN" }] }),
    /tax_query/,
  );
  await assert.rejects(wp.get_terms({ taxonomy: ["category", "post_tag"] }), /single/);
  assert.equal(requests.length, 0);
});

/** 在模拟站点上验证创建、更新、删除的目标和批量预检。 */
test("写入复用资源服务，文章回收与分类永久删除分开处理", async () => {
  const { client, requests } = mockClient(() => jsonResponse({ id: 2 }));
  const wp = createWordPress(client);
  await wp.write("post", "post", { operation: "create", data: { title: "标题" } });
  assert.equal(requestBody(requests[0]).title, "标题");
  await wp.write("taxonomy", "category", { operation: "update", id: 2, data: { name: "名称" } });
  assert.ok(requests[1].url.pathname.endsWith("/categories/2"));
  await wp.delete("post", "post", { id: 2 });
  await wp.delete("taxonomy", "category", { id: 2 });
  assert.equal(requests[2].url.searchParams.get("force"), "false");
  assert.equal(requests[3].url.searchParams.get("force"), "true");
  await assert.rejects(wp.delete("taxonomy", "category", { id: 2, force: true }), /force/);
  await assert.rejects(
    wp.write("post", "post", { operation: "update", ids: [1, 1], data: { title: "标题" } }),
    /duplicate/,
  );
  assert.equal(requests.length, 4);
});
