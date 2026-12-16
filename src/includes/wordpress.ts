import { isJsonObject } from "./objects.js";
import type { RestRequester } from "../core/index.js";
import { createWordPressRegistry, type WordPressRegistry } from "./registry.js";
import { createWordPressRest } from "./rest/index.js";
import { executeResourcePage } from "./rest/query.js";
import { postFromRest, termFromRest } from "./rest/entities.js";
import { postQueryInput, termQueryInput, type PostQueryArgs, type TermQueryArgs } from "./rest/query-adapter.js";
import {
  normalizePostWrite,
  normalizeTermWrite,
  type PostWriteFields,
  type PostUpdateFields,
  type TermWriteFields,
  type TermUpdateFields,
} from "./rest/write-fields.js";

/** 绑定一个站点的原生注册表。 */
export function createWordPress(client: RestRequester, registry: WordPressRegistry = createWordPressRegistry()) {
  const rest = createWordPressRest(client, registry);
  const resolve = rest.resolve;
  /** 执行文章查询并在独立模型上记录本次分页结果。 */
  async function query_posts(args: PostQueryArgs = {}) {
    const { query, request } = postQueryInput(args, registry);
    const postType = query.query_vars.post_type;
    const page = await executeResourcePage(client, request);
    const posts = page.items.map((row) => postFromRest(row, Array.isArray(postType) ? postType[0] : postType));
    return Object.assign(query, {
      /** 当前页文章对象。 */
      posts,
      /** 当前页实际返回数量。 */
      post_count: posts.length,
      /** 所有匹配的文章总数。 */
      found_posts: page.pagination.total,
      /** 当前分页大小对应的总页数。 */
      max_num_pages: page.pagination.totalPages,
      /** 本次 REST 响应的分页信息。 */
      pagination: page.pagination,
    });
  }
  /** 执行分类项查询并保留规范化参数和分页统计。 */
  async function query_terms(args: TermQueryArgs = {}) {
    const { query, request } = termQueryInput(args, registry);
    const page = await executeResourcePage(client, request);
    const terms = page.items.map((row) => termFromRest(row, query.query_vars.taxonomy?.[0] ?? "category"));
    return Object.assign(query, {
      /** 本页分类项。 */
      terms,
      /** 本页实际数量。 */
      term_count: terms.length,
      /** 匹配的分类项总数。 */
      found_terms: page.pagination.total,
      /** 总页数。 */
      max_num_pages: page.pagination.totalPages,
      /** 本次 REST 响应的分页信息。 */
      pagination: page.pagination,
    });
  }
  /** 按对象中的 ID 更新文章。 */
  async function wp_update_post(input: PostUpdateFields) {
    if (arguments.length !== 1 || !isJsonObject(input)) throw new TypeError("Expected one post object.");
    const { ID, ...values } = input;
    const { type, data } = normalizePostWrite(values);
    const target = resolve("post", type);
    return postFromRest(await rest.update({ target, id: ID, data }), type);
  }
  /** 按对象中的 term_id 更新分类项。 */
  async function wp_update_term(input: TermUpdateFields) {
    if (arguments.length !== 1 || !isJsonObject(input)) throw new TypeError("Expected one term object.");
    const { term_id, ...values } = input;
    const { type, data } = normalizeTermWrite(values);
    const target = resolve("taxonomy", type);
    return termFromRest(await rest.update({ target, id: term_id, data }), type);
  }
  return {
    ...registry,
    /** 当前站点的注册表，可显式传入其他实例以共享类型定义。 */
    registry,
    /** 原始资源操作与原生对象操作共用同一注册表。 */
    rest,
    query_posts,
    query_terms,
    wp_update_post,
    wp_update_term,
    /** 按原生标识读取单篇文章，省略类型时使用普通文章端点。 */
    async get_post(id: number, postType = "post", context?: "view" | "edit") {
      const target = resolve("post", postType);
      return postFromRest(await rest.get({ target, id, context }), postType);
    },
    /** 按原生文章条件读取一页文章及分页信息。 */
    async get_posts(args: PostQueryArgs = {}) {
      const { posts, pagination } = await query_posts(args);
      return { items: posts, pagination };
    },
    /** 按分类法和编号读取单个分类项。 */
    async get_term(id: number, taxonomy = "category", context?: "view" | "edit") {
      const target = resolve("taxonomy", taxonomy);
      return termFromRest(await rest.get({ target, id, context }), taxonomy);
    },
    /** 按原生分类条件读取一页分类项及分页信息。 */
    async get_terms(args: TermQueryArgs = {}) {
      const { terms, pagination } = await query_terms(args);
      return { items: terms, pagination };
    },

    /** 按指定文章类型创建文章，返回核心对象。 */
    async wp_insert_post(input: PostWriteFields) {
      if (arguments.length !== 1 || !isJsonObject(input)) throw new TypeError("Expected one post object.");
      const { type: postType, data } = normalizePostWrite(input);
      const target = resolve("post", postType);
      return postFromRest(await rest.create({ target, data }), postType);
    },

    /** 默认请求移入回收站，不在失败后切换为永久删除。 */
    async wp_delete_post(id: number, postType = "post", force = false) {
      return rest.delete({ target: resolve("post", postType), id, force });
    },
    /** 在指定分类法下创建分类项。 */
    async wp_insert_term(input: TermWriteFields) {
      if (arguments.length !== 1 || !isJsonObject(input)) throw new TypeError("Expected one term object.");
      const { type: taxonomy, data } = normalizeTermWrite(input);
      const target = resolve("taxonomy", taxonomy);
      return termFromRest(await rest.create({ target, data }), taxonomy);
    },

    /** 分类项无回收站，直接使用分类端点的永久删除策略。 */
    async wp_delete_term(id: number, taxonomy = "category") {
      return rest.delete({ target: resolve("taxonomy", taxonomy), id });
    },
  };
}

/** 绑定通信能力与注册表的 WordPress 原生操作实例。 */
export type WordPress = ReturnType<typeof createWordPress>;
