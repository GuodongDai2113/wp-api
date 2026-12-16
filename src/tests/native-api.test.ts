import assert from "node:assert/strict";
import test from "node:test";
import {
  createWordPress,
  createWordPressRegistry,
  defaultRegistry,
  WP_Query,
  WP_Term_Query,
} from "../includes/index.js";
import {
  businessRegistry,
  getResourceTargetConfig,
  resolveResourceTarget,
  getResourceNames,
} from "../features/base/resources/definitions.js";
import { registerExtensionDefinitions, withEnabledExtensions } from "../features/base/extension-scope.js";
import { mockClient, jsonResponse, requestBody } from "./features/helpers.js";

/** 原生写入使用单对象参数，保留可清空值。 */
test("原生文章写入按对象选路并转换字段", async () => {
  const { client, requests } = mockClient(() => jsonResponse({ id: 7, title: { raw: "原文" } }));
  const wp = createWordPress(client);
  const created = await wp.wp_insert_post({
    post_type: "page",
    post_title: "标题",
    post_content: "",
    post_status: "draft",
    post_parent: 0,
    menu_order: 0,
    post_date: "2026-12-16 08:10:20",
    post_author: "3",
    comment_status: "closed",
    meta_input: { visible: false },
  });
  assert.equal(created.post_type, "page");
  assert.equal(requests[0].url.pathname, "/site/wp-json/wp/v2/pages");
  assert.deepEqual(requestBody(requests[0]), {
    title: "标题",
    content: "",
    status: "draft",
    parent: 0,
    menu_order: 0,
    date: "2026-12-16T08:10:20",
    author: 3,
    comment_status: "closed",
    meta: { visible: false },
  });
  await wp.wp_update_post({
    ID: 7,
    post_title: "更新",
    post_name: "new",
    post_category: [],
    tags_input: [4],
    featured_media: 0,
  });
  assert.equal(requests[1].url.pathname, "/site/wp-json/wp/v2/posts/7");
  assert.deepEqual(requestBody(requests[1]), {
    title: "更新",
    slug: "new",
    categories: [],
    tags: [4],
    featured_media: 0,
  });
  await wp.wp_update_term({ term_id: 7, taxonomy: "post_tag", name: "历史", meta_input: { tag: "a" } });
  assert.equal(requests[2].url.pathname, "/site/wp-json/wp/v2/tags/7");
  assert.deepEqual(requestBody(requests[2]), { name: "历史", meta: { tag: "a" } });
});

/** 冲突的输入不得静默选取某一侧的字段或路由。 */
test("旧字段和位置参数在请求前拒绝", async () => {
  const { client, requests } = mockClient(() => jsonResponse({ id: 7 }));
  const wp = createWordPress(client);
  // @ts-expect-error 验证动态调用也拒绝旧字段和位置参数。
  await assert.rejects(wp.wp_insert_post({ title: "旧" }), /not supported/);
  // @ts-expect-error 验证动态调用也拒绝旧字段和位置参数。
  await assert.rejects(wp.wp_insert_post({ post_type: "page", post_title: "新" }, "post"), /one post/);
  // @ts-expect-error 更新文章必须在同一个对象中提供编号和内容。
  await assert.rejects(wp.wp_update_post(7, { post_title: "新" }), /one post/);
  // @ts-expect-error 更新分类项必须在同一个对象中提供编号和内容。
  await assert.rejects(wp.wp_update_term(7, { name: "新" }), /one term/);
  // @ts-expect-error 分类法标识必须放在对象内。
  await assert.rejects(wp.wp_insert_term({ name: "新" }, "genre"), /one term/);
  await assert.rejects(wp.wp_update_post({ ID: 0, post_content: "" }), /positive/);
  await assert.rejects(wp.wp_insert_post({ post_title: "新", post_author: "bad" }), /Author/);
  // @ts-expect-error 验证动态调用也拒绝旧字段和位置参数。
  await assert.rejects(wp.wp_update_term({ term_id: 1, meta: {}, meta_input: {} }), /not supported/);
  assert.equal(requests.length, 0);
});

/** 查询实例同时暴露本页数量、上游总数、总页数和核心参数。 */
test("原生查询每次只读取一页并保留模型", async () => {
  const { client, requests } = mockClient((_, index) =>
    index === 0 ? jsonResponse([{ id: 7 }, { id: 9 }], 200, [12, 2]) : jsonResponse([], 200, [0, 0]),
  );
  const wp = createWordPress(client);
  const posts = await wp.query_posts({ post_type: "page", posts_per_page: 10, paged: 2, orderby: "ID", order: "DESC" });
  assert.ok(posts instanceof WP_Query);
  assert.equal(posts.post_count, 2);
  assert.equal(posts.found_posts, 12);
  assert.equal(posts.max_num_pages, 2);
  assert.equal(posts.posts[0].post_type, "page");
  assert.equal(posts.query_vars.paged, 2);
  assert.deepEqual(Object.fromEntries(requests[0].url.searchParams), {
    page: "2",
    per_page: "10",
    orderby: "id",
    order: "desc",
  });
  const terms = await wp.query_terms({ taxonomy: "category", parent: 0, hide_empty: false });
  assert.ok(terms instanceof WP_Term_Query);
  assert.deepEqual(terms.terms, []);
  assert.equal(terms.term_count, 0);
  assert.equal(terms.found_terms, 0);
  assert.equal(terms.max_num_pages, 0);
  assert.equal(terms.query_vars.hide_empty, false);
  assert.equal(requests.length, 2);
});

/** 默认注册无需额外装配，资源视图可反映运行中的路由变化。 */
test("默认注册表和独立注册表共享索引规则且保留扩展归属", () => {
  const type = businessRegistry.register_post_type("review", { show_in_rest: true, rest_base: "reviews" });
  const target = resolveResourceTarget("post", "review");
  assert.equal(getResourceTargetConfig(target).route, "reviews");
  type.rest_base = "essays";
  businessRegistry.register_taxonomy("subject", "review", { show_in_rest: true, rest_base: "subjects" });
  assert.equal(getResourceTargetConfig(target).route, "essays");
  assert.deepEqual(getResourceTargetConfig(target).taxonomies, { subject: "subjects" });
  const book = registerExtensionDefinitions("library", () => {
    businessRegistry.register_post_type("book", { show_in_rest: true, rest_base: "books" });
    businessRegistry.register_taxonomy("genre", "book", { show_in_rest: true, rest_base: "genres" });
    return resolveResourceTarget("post", "book");
  });
  assert.equal(defaultRegistry.post_type_exists("book"), false);
  withEnabledExtensions(["library"], () => {
    assert.deepEqual(getResourceTargetConfig(resolveResourceTarget("post", "book")).taxonomies, { genre: "genres" });
  });
  withEnabledExtensions([], () => {
    assert.throws(() => resolveResourceTarget("taxonomy", "genre"), /Unknown/);
    assert.throws(() => getResourceTargetConfig(book), /Unknown/);
    assert.ok(!getResourceNames().includes("book"));
    assert.equal(businessRegistry.get_post_type_object("book"), null);
    assert.equal(businessRegistry.get_taxonomy("genre"), false);
    assert.deepEqual(businessRegistry.get_object_taxonomies("book"), []);
    assert.deepEqual(businessRegistry.get_rest_candidates("books"), []);
  });
});

/** 单次访问不能扫描全部文章类型和分类法。 */
test("实例按索引定位路由，修改路径后重新检查冲突", async () => {
  const registry = createWordPressRegistry();
  const type = registry.register_post_type("book", { show_in_rest: true, rest_base: "books" });
  const { client, requests } = mockClient(() => jsonResponse({ id: 1 }));
  const wp = createWordPress(client, registry);
  registry.get_post_types = () => {
    throw new Error("Unexpected type scan");
  };
  registry.get_taxonomies = () => {
    throw new Error("Unexpected taxonomy scan");
  };
  await wp.get_post(1, "book");
  type.rest_base = "pages";
  await assert.rejects(wp.get_post(1, "book"), /Duplicate/);
  type.rest_base = "titles";
  await wp.get_post(1, "page");
  await wp.get_post(1, "book");
  assert.equal(requests[2].url.pathname, "/site/wp-json/wp/v2/titles/1");
});
/** 默认文章类型上的扩展分类字段必须随调用作用域一同关闭。 */
test("默认注册表不会向其他扩展泄漏动态分类字段", () => {
  registerExtensionDefinitions("topics", () =>
    businessRegistry.register_taxonomy("topic", "post", { show_in_rest: true, rest_base: "topics" }),
  );
  const target = resolveResourceTarget("post", "post");
  withEnabledExtensions(["topics"], () => assert.equal(getResourceTargetConfig(target).taxonomies?.topic, "topics"));
  withEnabledExtensions([], () => {
    assert.equal(getResourceTargetConfig(target).taxonomies?.topic, undefined);
    assert.throws(() => resolveResourceTarget("taxonomy", "topic"), /Unknown/);
  });
});
