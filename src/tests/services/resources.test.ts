import assert from "node:assert/strict";
import test from "node:test";

import { resources } from "../../services/index.js";
import { site, body, page } from "./helpers.js";

test("资源计数只读取一个 ID，按调用方指定的每页数量换算页数", async (t) => {
  const { client, calls } = site(t, page([{ id: 1 }], 21, 21));
  const result = await resources
    .createWordPress(client)
    .query("post", "post", { operation: "count", query: { per_page: 10, author: 1 } });
  assert.deepEqual(result, { target: { type: "post", post_type: "post" }, total: 21, totalPages: 3, perPage: 10 });
  assert.equal(calls[0].route, "/wp/v2/posts");
  const params = calls[0].url.searchParams;
  assert.equal(params.get("per_page"), "1");
  assert.equal(params.get("_fields"), "id");
  assert.equal(params.get("author"), "1");
});

test("资源查询在发送前拒绝越界分页、错误命名和不适用的筛选条件", async (t) => {
  const wp = resources.createWordPress(site(t).client);
  for (const query of [
    { hide_empty: false },
    { include: [] },
    { _fields: "title" },
    { rest_route: "foo" },
    { categories: [] },
    { page: 0 },
    { per_page: 101 },
    { perPage: 10 },
    { orderBy: "date" },
  ]) {
    await assert.rejects(wp.query("post", "post", { operation: "list", query }), /query\./);
  }
  await assert.rejects(wp.query("taxonomy", "post_tag", { operation: "list", query: { parent: 0 } }), /query.parent/);
});

test("自定义文章和分类使用注册的 REST 路径并拒绝混用分类参数", async (t) => {
  const { client, calls } = site(t, page([{ id: 1 }]));
  const registry = resources.createBusinessRegistry();
  const wp = resources.createWordPress(client, registry);
  registry.registerPostType("book", { showInRest: true, restBase: "books" });
  registry.registerTaxonomy("genre", "book", { showInRest: true, restBase: "genres" });
  await wp.query("post", "book", { operation: "list", full: true, query: { genres: [4, 5] } });
  assert.equal(calls[0].route, "/wp/v2/books");
  assert.equal(calls[0].url.searchParams.get("genres"), "4,5");
  await assert.rejects(
    wp.query("post", "book", { operation: "list", query: { genres: [5], taxonomies: { genre: [5] } } }),
    /Cannot mix/,
  );
});

test("创建文章保留空分类和假值，更新分类使用对应条目路径", async (t) => {
  const { client, calls } = site(t, { id: 5 }, { id: 7 });
  const wp = resources.createWordPress(client);
  await wp.write("post", "post", {
    operation: "create",
    data: { title: "标题", featuredMedia: 0, categories: [], meta: { custom: false } },
  });
  assert.deepEqual(body(calls[0]), { title: "标题", featured_media: 0, categories: [], meta: { custom: false } });
  await wp.write("taxonomy", "category", { operation: "update", id: 7, data: { name: "分类" } });
  assert.equal(calls[1].route, "/wp/v2/categories/7");
  assert.deepEqual(body(calls[1]), { name: "分类" });
});

test("文章默认移入回收站，分类删除由服务指定永久删除", async (t) => {
  const { client, calls } = site(t, { id: 7, status: "trash" }, { deleted: true, previous: { id: 7 } });
  const wp = resources.createWordPress(client);
  await wp.delete("post", "post", { id: 7 });
  await wp.delete("taxonomy", "category", { id: 7 });
  assert.equal(calls[0].method, "DELETE");
  assert.notEqual(calls[0].url.searchParams.get("force"), "true");
  assert.equal(calls[1].url.searchParams.get("force"), "true");
  await assert.rejects(wp.delete("taxonomy", "category", { id: 7, force: true }), /force/);
});

test("原生排序名称通过 SDK 转换后仍按 WordPress REST 约定发送", async (t) => {
  const { client, calls } = site(t, page([]), page([]), page([]));
  const wp = resources.createWordPress(client);
  await wp.query("post", "page", { operation: "list", query: { orderby: "menu_order" } });
  await wp.query("post", "post", { operation: "list", query: { orderby: "include_slugs", slug: ["first", "second"] } });
  await wp.query("taxonomy", "category", { operation: "list", query: { orderby: "term_group", hide_empty: false } });
  assert.deepEqual(
    calls.map((call) => call.url.searchParams.get("orderby")),
    ["menu_order", "include_slugs", "term_group"],
  );
  assert.equal(calls[2].url.searchParams.get("hide_empty"), "false");
});

test("SDK 校验筛选条件时不丢弃传给错误资源的参数", async (t) => {
  const wp = resources.createWordPress(site(t).client);
  for (const query of [
    { author_exclude: [3] },
    { modified_after: "2026-01-01T00:00:00" },
    { status: "publish" },
    { tags: [1] },
  ]) {
    await assert.rejects(wp.query("taxonomy", "category", { operation: "list", query }), /query\./);
  }
  for (const query of [
    { orderby: "menu_order" },
    { orderby: "include_slugs" },
    { author_exclude: [1, 1] },
    { taxonomies: { category: [] } },
  ]) {
    await assert.rejects(wp.query("post", "post", { operation: "list", query }), /query\./);
  }
});
