import assert from "node:assert/strict";
import test from "node:test";
import {
  WP_Post,
  WP_Post_Type,
  WP_Query,
  WP_Tax_Query,
  WP_Taxonomy,
  WP_Term,
  WP_Term_Query,
  createWordPressRegistry,
  register_post_type,
  register_taxonomy,
  get_post_type_object,
  get_taxonomy,
  get_object_taxonomies,
} from "../includes/index.js";
import {
  createResourceResolver,
  createBusinessRegistry,
  getResourceTargetConfig,
  resolveResourceTarget,
} from "../features/base/resources/index.js";
import { buildResourceQuery } from "../includes/rest/filters.js";
import { registerExtensionDefinitions } from "../features/base/extension-scope.js";
import { withExtensionScope } from "../features/base/schema/tool-scope.js";

test("文章与分类项保留核心字段、初始值和独立副本", () => {
  const post = new WP_Post({ ID: 42, post_type: "attachment" });
  assert.equal(post.post_author, "0");
  assert.equal(post.comment_count, "0");
  assert.equal(post.post_date_gmt, "0000-00-00 00:00:00");
  assert.equal(post.filter, null);
  const data = post.to_array();
  data.post_title = "副本";
  assert.equal(post.post_title, "");
  assert.equal(data.post_type, "attachment");
  const term = new WP_Term({ term_id: 8, taxonomy: "nav_menu" });
  assert.equal(term.to_array().filter, "raw");
  assert.equal(term.term_group, "");
  assert.equal(term.parent, 0);
});

test("根据核心注册参数推导公开性、归档和管理界面", () => {
  const hidden = new WP_Post_Type("private_item");
  assert.equal(hidden.public, false);
  assert.equal(hidden.exclude_from_search, true);
  assert.equal(hidden.rest_namespace, false);
  const type = new WP_Post_Type("book", {
    public: true,
    has_archive: "books",
    show_ui: false,
    show_in_menu: "tools.php",
    show_in_rest: true,
  });
  assert.equal(type.randomable, true);
  assert.equal(type.show_in_menu, false);
  assert.equal(type.show_in_admin_bar, false);
  assert.equal(type.show_in_nav_menus, true);
  assert.equal(type.rest_namespace, "wp/v2");
  assert.equal(type.query_var, "book");
  const tax = new WP_Taxonomy("genre", ["book", "book", "post"], {
    public: false,
    hierarchical: true,
    show_in_rest: true,
    rest_namespace: "catalog/v1",
    default_term: "未分类",
    capabilities: { assign_terms: "edit_books" },
  });
  assert.deepEqual(tax.object_type, ["book", "post"]);
  assert.equal(tax.query_var, false);
  assert.equal(tax.show_tagcloud, false);
  assert.equal(tax.meta_box_cb, "post_categories_meta_box");
  assert.equal(tax.cap.manage_terms, "manage_categories");
  assert.equal(tax.cap.assign_terms, "edit_books");
  assert.deepEqual(tax.default_term, { name: "未分类", slug: "", description: "" });
  assert.equal(tax.rest_namespace, "catalog/v1");
});

test("文章查询保留原始参数并处理分页、延迟加载与分类缓存", () => {
  const query = new WP_Query({
    s: "词语",
    posts_per_page: -1,
    update_post_term_cache: false,
    lazy_load_term_meta: true,
  });
  assert.equal(query.query.update_post_term_cache, false);
  assert.equal(query.query_vars.update_post_term_cache, true);
  assert.equal(query.query_vars.post_type, "any");
  assert.equal(query.query_vars.nopaging, true);
  assert.equal(new WP_Query({ update_post_term_cache: false }).query_vars.lazy_load_term_meta, false);
  assert.equal(new WP_Query({ posts_per_page: -5 }).query_vars.posts_per_page, 5);
  assert.equal(new WP_Query({ posts_per_page: 0 }).query_vars.posts_per_page, undefined);
});

test("分类项查询区分顶级、直接父级和全部模式", () => {
  const root = new WP_Term_Query({
    taxonomy: "category",
    parent: 0,
    child_of: 3,
    number: "-4",
    offset: -2,
    hide_empty: false,
  }).query_vars;
  assert.deepEqual(root.taxonomy, ["category"]);
  assert.equal(root.parent, 0);
  assert.equal(root.child_of, 3);
  assert.equal(root.number, 4);
  assert.equal(root.offset, 2);
  assert.equal(root.hide_empty, false);
  assert.equal(new WP_Term_Query({ parent: 7, child_of: 3 }).query_vars.child_of, false);
  const all = new WP_Term_Query({ get: "all", parent: 7, childless: true, pad_counts: true }).query_vars;
  assert.equal(all.child_of, 0);
  assert.equal(all.hide_empty, 0);
  assert.equal(all.childless, false);
  assert.equal(all.hierarchical, false);
  assert.equal(all.pad_counts, false);
});

test("嵌套分类条件按首个有效字段和首组非空值汇总", () => {
  const { tax_query } = new WP_Query({
    tax_query: [
      { taxonomy: "genre", operator: "EXISTS" },
      {
        relation: "or",
        clauses: [
          { taxonomy: "genre", field: "slug", terms: "history" },
          { taxonomy: "hidden", operator: "NOT IN", terms: 9 },
        ],
      },
      { taxonomy: "genre", terms: [4] },
      { clauses: [] },
    ],
  });
  assert.equal(tax_query.relation, "AND");
  assert.equal(tax_query.queries.length, 3);
  const nested = tax_query.queries[1];
  assert.ok(nested instanceof WP_Tax_Query);
  assert.equal(nested.relation, "OR");
  assert.deepEqual(tax_query.queried_terms.genre, { field: "term_id", terms: ["history"] });
  assert.equal(tax_query.queried_terms.hidden, undefined);
});

test("同名注册函数支持先声明文章类型，再补齐分类法", () => {
  const book = register_post_type("Book", { taxonomies: ["category", "genre"] });
  assert.ok(book instanceof WP_Post_Type);
  assert.equal(get_post_type_object("book"), book);
  const genre = register_taxonomy("genre", []);
  assert.equal(get_taxonomy("genre"), genre);
  assert.deepEqual(genre.object_type, ["book"]);
  assert.deepEqual(get_object_taxonomies("book"), ["category", "genre"]);
  assert.equal(get_taxonomy("unknown"), false);
  assert.equal(get_post_type_object("unknown"), null);
});

test("独立注册表支持反向关联、功能查询、标识校验及重复保护", () => {
  const wp = createWordPressRegistry();
  assert.equal(wp.post_type_exists("book"), false);
  const tax = wp.register_taxonomy("genre", ["book", "book"]);
  wp.register_post_type("book", { taxonomies: ["genre"], supports: ["editor"] });
  assert.equal(wp.post_type_supports("book", "autosave"), true);
  assert.equal(wp.post_type_supports("book", "title"), false);
  assert.equal(wp.register_taxonomy_for_object_type("genre", "book"), true);
  assert.equal(wp.register_taxonomy_for_object_type("genre", "missing"), false);
  assert.deepEqual(tax.object_type, ["book"]);
  assert.throws(() => wp.register_post_type("book"), /already/);
  assert.throws(() => wp.register_taxonomy("category", "book"), /already/);
  assert.throws(() => wp.register_post_type("x".repeat(21)), /Invalid/);
  assert.throws(() => wp.register_taxonomy("x".repeat(33), "book"), /Invalid/);
  assert.equal(wp.taxonomy_exists("post_tag"), true);
});

test("装配扩展后复用资源筛选、路由、分类关联与作用域", () => {
  const wp = createBusinessRegistry();
  const resolveResourceTarget = createResourceResolver(wp);
  registerExtensionDefinitions("library", () => {
    wp.register_post_type("book", {
      show_in_rest: true,
      rest_base: "books",
      hierarchical: true,
      taxonomies: ["category", "post_tag"],
      supports: ["page-attributes"],
    });
    wp.register_taxonomy("genre", "book", { show_in_rest: true, rest_base: "genres" });
    wp.register_taxonomy("internal", "book");
    wp.register_post_type("secret");
  });
  withExtensionScope(
    ["library"],
    () => true,
    () => {
      const target = resolveResourceTarget("post", "book");
      const config = getResourceTargetConfig(target);
      assert.equal(config.route, "books");
      assert.equal(config.supportsMenuOrder, true);
      assert.equal(config.hierarchical, true);
      assert.equal(getResourceTargetConfig(resolveResourceTarget("taxonomy", "genre")).route, "genres");
      assert.deepEqual(buildResourceQuery({ target, categories: [7], tags: [8], taxonomies: { genre: [1, 2] } }), {
        categories: "7",
        tags: "8",
        genres: "1,2",
      });
      assert.throws(() => resolveResourceTarget("post", "secret"), /Unknown/);
      assert.throws(() => resolveResourceTarget("taxonomy", "internal"), /Unknown/);
    },
  );
  withExtensionScope(
    [],
    () => true,
    () => assert.throws(() => resolveResourceTarget("post", "book"), /Unknown/),
  );
});

test("独立注册表拒绝命名空间或路由冲突且不污染默认注册表", () => {
  const wp = createWordPressRegistry();
  wp.register_taxonomy("topic", "note", { show_in_rest: true });
  const note = wp.register_post_type("note", { show_in_rest: true, rest_namespace: "catalog/v1" });
  assert.throws(() => createResourceResolver(wp)("post", "note"), /namespace/);
  note.rest_namespace = "wp/v2";
  note.rest_base = "posts";
  assert.throws(() => createResourceResolver(wp)("post", "note"), /Duplicate REST route/);
  assert.throws(() => resolveResourceTarget("taxonomy", "topic"), /Unknown/);
});
