import type { WordPressRegistry } from "../registry.js";
import { WP_Query, type WP_Query_Args } from "../post-query.js";
import { WP_Term_Query, type WP_Term_Query_Args } from "../term-query.js";
import { WP_Tax_Query } from "../tax-query.js";
import { prepareResourcePage } from "./query.js";
import { POST_ORDER_FIELDS, TERM_ORDER_FIELDS } from "./types.js";
import { getResourceTargetConfig } from "./definitions.js";
/** 仅开放可由当前通用文章端点准确表达的原生参数。 */
const postKeys = [
  "post_type",
  "posts_per_page",
  "paged",
  "s",
  "name",
  "post_name__in",
  "post_status",
  "author",
  "author__in",
  "author__not_in",
  "post__in",
  "post__not_in",
  "post_parent",
  "post_parent__not_in",
  "category__in",
  "tag__in",
  "tax_query",
  "order",
  "orderby",
] as const;
/** 分类项查询只允许能够映射至单一分类法端点的条件。 */
const termKeys = [
  "taxonomy",
  "number",
  "slug",
  "include",
  "exclude",
  "object_ids",
  "search",
  "parent",
  "hide_empty",
  "order",
  "orderby",
] as const;

/** 原生文章查询入口支持的参数子集。 */
export type PostQueryArgs = Pick<WP_Query_Args, (typeof postKeys)[number]>;
/** 原生分类项查询入口支持的参数子集。 */
export type TermQueryArgs = Pick<WP_Term_Query_Args, (typeof termKeys)[number]>;

/** 拒绝未实现的原生语义，避免悄悄扩大查询范围。 */
function checkKeys(args: object, keys: readonly string[]) {
  for (const key of Object.keys(args)) if (!keys.includes(key)) throw new TypeError("Unsupported query." + key);
}

/** 每次只能选择一个 REST 集合，省略时采用默认类型。 */
function single(value: string | string[] | null | undefined, fallback: string): string {
  if (value == null) return fallback;
  if (Array.isArray(value) && value.length !== 1) throw new TypeError("Expected a single REST collection.");
  return typeof value === "string" ? value : value[0];
}

/** 将逗号分隔的正整数转换为编号数组，禁止截断非法值。 */
function ids(value: string | number[] | undefined) {
  if (typeof value !== "string") return value;
  if (!/^\d+(?:\s*,\s*\d+)*$/.test(value)) throw new TypeError("Expected comma-separated IDs.");
  return value.split(",").map(Number);
}

/** 仅支持不同分类法之间取交集、单个分类法内按编号取并集。 */
function taxonomyFilters(group: WP_Tax_Query, registry: WordPressRegistry) {
  const result: Record<string, number[]> = Object.create(null);
  if (group.relation !== "AND") throw new TypeError("Unsupported query.tax_query relation.");
  for (const clause of group.queries) {
    if (
      clause instanceof WP_Tax_Query ||
      clause.field !== "term_id" ||
      clause.operator !== "IN" ||
      !clause.taxonomy ||
      Object.hasOwn(result, clause.taxonomy)
    )
      throw new TypeError("Unsupported or duplicate query.tax_query clause.");
    const tax = getResourceTargetConfig({ type: "taxonomy", taxonomy: clause.taxonomy }, registry);
    if (tax.hierarchical !== false && clause.include_children)
      throw new TypeError("query.tax_query requires include_children=false for hierarchical terms.");
    result[clause.taxonomy] = clause.terms.map((term) =>
      typeof term === "string" && /^\d+$/.test(term) ? Number(term) : typeof term === "number" ? term : NaN,
    );
  }
  return Object.keys(result).length ? result : undefined;
}

/** 原生排序关键字对应的 REST 参数值。 */
const postOrderFields = new Map([
  ["ID", "id"],
  ["post__in", "include"],
  ["post_name__in", "include_slugs"],
  ["name", "slug"],
]);

/** 验证排序字段并将其缩窄为端点支持的枚举值。 */
function sorting<T extends string>(fields: readonly T[], orderby: string | undefined) {
  if (orderby === undefined) return undefined;
  const field = fields.find((candidate) => candidate === orderby);
  if (!field) throw new TypeError("Invalid orderby.");
  return field;
}

/** 统一排序方向的大小写，拒绝未知方向。 */
function direction(value: string | undefined) {
  if (value === undefined) return undefined;
  const normalized = value.toLowerCase();
  if (normalized !== "desc" && normalized !== "asc") throw new TypeError("Invalid order.");
  return normalized;
}

/** 将原生文章查询解析为经过资源能力校验的单页请求。 */
export function postQueryInput(args: PostQueryArgs, registry: WordPressRegistry) {
  checkKeys(args, postKeys);
  const post_type = single(args.post_type, "post");
  const query = new WP_Query({ ...args, post_type });
  const v = query.query_vars;
  if (v.author !== undefined && v.author__in !== undefined) throw new TypeError("Choose author or author__in.");
  if (v.name !== undefined && v.post_name__in !== undefined) throw new TypeError("Choose name or post_name__in.");
  if (v.nopaging) throw new TypeError("Unpaged queries are unsupported by the REST collection endpoint.");
  if (v.orderby !== undefined && typeof v.orderby !== "string") throw new TypeError("Unsupported query.orderby.");
  const orderby = v.orderby === undefined ? undefined : (postOrderFields.get(v.orderby) ?? v.orderby);
  const request = prepareResourcePage(
    {
      /** 使用当前注册表解析文章类型。 */
      target: { type: "post", post_type },
      /** 每页记录数。 */
      per_page: v.posts_per_page,
      /** 当前页码。 */
      page: v.paged,
      /** 搜索内容。 */
      search: v.s,
      /** 精确别名。 */
      slug: v.name ?? v.post_name__in,
      /** 发布状态。 */
      status: v.post_status,
      /** 作者范围。 */
      author: typeof v.author === "string" ? ids(v.author) : (v.author ?? v.author__in),
      /** 排除作者。 */
      author_exclude: v.author__not_in,
      /** 包含文章。 */
      include: v.post__in,
      /** 排除文章。 */
      exclude: v.post__not_in,
      /** 父级文章。 */
      parent: v.post_parent,
      /** 排除父级。 */
      parent_exclude: v.post_parent__not_in,
      /** 分类目录。 */
      categories: v.category__in,
      /** 文章标签。 */
      tags: v.tag__in,
      /** 关联分类法。 */
      taxonomies: taxonomyFilters(query.tax_query, registry),
      /** 排序方向。 */
      order: direction(v.order),
      /** 排序依据。 */
      orderby: sorting(POST_ORDER_FIELDS, orderby),
    },
    registry,
  );
  return { query, request };
}

/** 使用核心分类项默认值，保留顶级编号零和显式显示空项的设置。 */
export function termQueryInput(args: TermQueryArgs, registry: WordPressRegistry) {
  checkKeys(args, termKeys);
  const taxonomy = single(args.taxonomy, "category");
  const query = new WP_Term_Query({ ...args, taxonomy });
  const v = query.query_vars;
  const posts = typeof v.object_ids === "string" ? ids(v.object_ids) : v.object_ids;
  if (Array.isArray(posts) && posts.length !== 1) throw new TypeError("query.object_ids requires one post.");
  if (![0, 1, true, false].includes(v.hide_empty)) throw new TypeError("Invalid query.hide_empty.");
  const request = prepareResourcePage(
    {
      /** 使用当前注册表解析分类法。 */
      target: { type: "taxonomy", taxonomy },
      /** 显式传入的数量必须符合 REST 分页限制。 */
      per_page: args.number === undefined ? undefined : v.number,
      /** 精确别名。 */
      slug: v.slug,
      /** 包含分类项。 */
      include: ids(args.include),
      /** 排除分类项。 */
      exclude: ids(args.exclude),
      /** 关联文章。 */
      post: Array.isArray(posts) ? posts[0] : (posts ?? undefined),
      /** 搜索内容。 */
      search: v.search,
      /** 父级分类项。 */
      parent: v.parent,
      /** 是否隐藏空分类项。 */
      hide_empty: Boolean(v.hide_empty),
      /** 排序依据。 */
      orderby: sorting(TERM_ORDER_FIELDS, v.orderby === "term_id" ? "id" : v.orderby),
      /** 排序方向。 */
      order: direction(v.order),
    },
    registry,
  );
  return { query, request };
}
