import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createWordPress, createWordPressRegistry, WP_Post, WP_Term } from "../includes/index.js";
import { prepareResourcePage } from "../includes/rest/query.js";
import { mockClient, jsonResponse, requestBody } from "./features/helpers.js";

/** 检查所有静态依赖和类型依赖，避免核心重新引用业务、工具和本地文件模块。 */
test("includes 仅引用自身和 core 项目模块", async () => {
  const source = fileURLToPath(new URL("../../../src", import.meta.url));
  const root = resolve(source, "includes");
  for (const path of await readdir(root, { recursive: true })) {
    if (!path.endsWith(".ts")) continue;
    const file = resolve(root, path);
    const imports = ts.preProcessFile(await readFile(file, "utf8")).importedFiles;
    for (const { fileName } of imports) {
      assert.ok(fileName.startsWith("."), path + " -> " + fileName);
      const layer = relative(source, resolve(dirname(file), fileName)).split(sep)[0];
      assert.ok(["core", "includes"].includes(layer), path + " -> " + fileName);
    }
  }
});

/** 同一标识在不同站点上可以关联不同端点，后注册分类法立即生效。 */
test("并发站点的注册、路由和分类关联相互隔离", async () => {
  const first = mockClient(() => jsonResponse([{ id: 1 }], 200, [1, 1]));
  const second = mockClient(() => jsonResponse([{ id: 2 }], 200, [1, 1]));
  const a = createWordPress(first.client);
  const b = createWordPress(second.client);
  a.register_post_type("book", { show_in_rest: true, rest_base: "books", taxonomies: ["genre"] });
  b.register_post_type("book", { show_in_rest: true, rest_base: "library" });
  assert.deepEqual(a.get_object_taxonomies("book"), []);
  await a.get_posts({ post_type: "book" });
  a.register_taxonomy("genre", [], { show_in_rest: true, rest_base: "genres" });
  assert.deepEqual(a.get_object_taxonomies("book"), ["genre"]);
  const [x, y] = await Promise.all([
    a.get_posts({ post_type: "book", tax_query: [{ taxonomy: "genre", terms: [3, 5] }] }),
    b.get_posts({ post_type: "book" }),
  ]);
  assert.equal(x.items[0].post_type, "book");
  assert.equal(y.items[0].ID, 2);
  assert.equal(first.requests[1].url.pathname, "/site/wp-json/wp/v2/books");
  assert.equal(first.requests[1].url.searchParams.get("genres"), "3,5");
  assert.equal(second.requests[0].url.pathname, "/site/wp-json/wp/v2/library");
  assert.equal(b.taxonomy_exists("genre"), false);
  await assert.rejects(b.get_terms({ taxonomy: "genre" }), /Unknown/);
  await assert.rejects(createWordPress(first.client).get_post(1, "book"), /Unknown/);
  assert.equal(first.requests.length, 2);
  assert.equal(second.requests.length, 1);
});

/** 注册表可以由调用方预先建立，插入和更新返回原生对象，删除遵守对应策略。 */
test("核心文章与分类项增删改使用同一份注册信息", async () => {
  const registry = createWordPressRegistry();
  registry.register_post_type("book", { show_in_rest: true, rest_base: "books" });
  registry.register_taxonomy("genre", "book", { show_in_rest: true, rest_base: "genres" });
  const { client, requests } = mockClient(() => jsonResponse({ id: 8, title: { raw: "标题" }, name: "历史" }));
  const wp = createWordPress(client, registry);
  const post = await wp.wp_insert_post({ post_type: "book", post_title: "标题", tax_input: { genre: [4] } });
  assert.ok(post instanceof WP_Post);
  assert.equal(post.post_type, "book");
  assert.deepEqual(requestBody(requests[0]), { title: "标题", genres: [4] });
  await wp.wp_update_post({ ID: 8, post_type: "book", post_status: "draft" });
  assert.equal(requests[1].url.pathname, "/site/wp-json/wp/v2/books/8");
  const term = await wp.wp_insert_term({ taxonomy: "genre", name: "历史" });
  assert.ok(term instanceof WP_Term);
  assert.equal(term.taxonomy, "genre");
  await wp.wp_update_term({ term_id: 8, taxonomy: "genre", slug: "history" });
  assert.equal(requests[3].url.pathname, "/site/wp-json/wp/v2/genres/8");
  await wp.wp_delete_post(8, "book");
  await wp.wp_delete_term(8, "genre");
  assert.equal(requests[4].url.searchParams.get("force"), "false");
  assert.equal(requests[5].url.searchParams.get("force"), "true");
});

/** 非公开类型和不支持的端点在请求前拒绝，其他合法端点可以独立读取。 */
test("拒绝隐藏资源、命名空间和同名路由，普通页面仍可访问", async () => {
  const { client, requests } = mockClient(() => jsonResponse({ id: 1 }));
  const wp = createWordPress(client);
  wp.register_post_type("hidden");
  wp.register_post_type("custom", { show_in_rest: true, rest_namespace: "custom/v1" });
  wp.register_post_type("collision", { show_in_rest: true, rest_base: "posts" });
  await assert.rejects(wp.get_post(1, "hidden"), /Unknown/);
  await assert.rejects(wp.get_post(1, "custom"), /namespace/);
  await assert.rejects(wp.get_post(1, "collision"), /Duplicate REST route/);
  await wp.get_post(1, "page");
  assert.equal(requests.length, 1);
});

/** 同名对象依靠原生标识与控制器区分，省略分页时交给站点决定。 */
test("原生目标不依赖复数键或工具默认分页", async () => {
  const { client, requests } = mockClient(() => jsonResponse([], 200, [0, 0]));
  const wp = createWordPress(client);
  wp.register_post_type("topic", { show_in_rest: true, rest_base: "articles" });
  wp.register_taxonomy("topic", "topic", { show_in_rest: true, rest_base: "subjects" });
  const target = wp.resolveResourceTarget("post", "topic");
  assert.deepEqual(target, { type: "post", post_type: "topic" });
  assert.deepEqual(wp.resolveResourceTarget("taxonomy", "topic"), { type: "taxonomy", taxonomy: "topic" });
  await wp.get_posts({ post_type: "topic" });
  await wp.get_terms({ taxonomy: "topic" });
  assert.equal(requests[0].url.pathname, "/site/wp-json/wp/v2/articles");
  assert.equal(requests[1].url.pathname, "/site/wp-json/wp/v2/subjects");
  for (const { url } of requests) assert.equal(url.searchParams.has("per_page"), false);
  assert.throws(() => prepareResourcePage({ ...{ perPage: 2 }, target }), /perPage/);
  assert.throws(() => prepareResourcePage({ ...{ orderBy: "date" }, target }), /orderBy/);
});
