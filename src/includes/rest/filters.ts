import { taxonomyFields } from "./taxonomy.js";
import { compactObject } from "../objects.js";
import { getResourceTargetConfig } from "./definitions.js";
import { type QueryParameters } from "../../core/index.js";
import {
  assertOptionalNonNegativeId,
  assertDateTime,
  assertPerPage,
  assertPositiveId,
  assertUniquePositiveIds,
} from "../validation.js";
import {
  POST_ORDER_FIELDS,
  TERM_ORDER_FIELDS,
  type ResourceQueryInput,
  type ResourceCountInput,
  type ResourceListInput,
} from "./types.js";

/** 集合接受的筛选与分页字段，排除路由目标和响应字段选择。 */
export const collectionFields: ReadonlySet<string> = new Set([
  "page",
  "per_page",
  "search",
  "slug",
  "include",
  "exclude",
  "order",
  "orderby",
  "parent",
  "post",
  "hide_empty",
  "author",
  "author_exclude",
  "parent_exclude",
  "status",
  "modified_after",
  "modified_before",
  "after",
  "before",
  "categories",
  "tags",
  "taxonomies",
] satisfies (keyof ResourceListInput)[]);

/** 仅文章类型支持的集合筛选字段。 */
const postFilters = [
  "status",
  "author",
  "taxonomies",
  "categories",
  "tags",
  "author_exclude",
  "parent_exclude",
  "modified_after",
  "modified_before",
  "after",
  "before",
] as const;

/** 计数、分页及全量导出共用相同的筛选约束。 */
export function validateCollection(input: ResourceCountInput) {
  const config = getResourceTargetConfig(input.target);
  assertPerPage(input.per_page);
  if (input.search !== undefined && typeof input.search !== "string") throw new TypeError("Invalid search.");
  for (const key of ["include", "exclude", "author_exclude", "parent_exclude"] as const) {
    if (input[key]?.length === 0) throw new TypeError(key + " must not be empty.");
    assertUniquePositiveIds(input[key], key);
  }
  if (input.order !== undefined && !["asc", "desc"].includes(input.order)) throw new TypeError("Invalid order.");
  const allowed: readonly string[] = config.type === "post" ? POST_ORDER_FIELDS : TERM_ORDER_FIELDS;
  if (input.orderby !== undefined && !allowed.includes(input.orderby)) throw new TypeError("Invalid orderby.");
  if (input.orderby === "relevance" && !input.search?.trim()) throw new TypeError("Relevance requires search.");
  if (input.orderby === "include" && !input.include) throw new TypeError("Ordering by include requires include.");
  if (input.orderby === "include_slugs" && !input.slug) throw new TypeError("Ordering by include_slugs requires slug.");
  if (input.post !== undefined) assertPositiveId(input.post, "Post");
  assertOptionalNonNegativeId(input.parent, "Parent");
  const slugs = Array.isArray(input.slug) ? input.slug : [input.slug];
  if (input.slug !== undefined && (!slugs.length || slugs.some((slug) => typeof slug !== "string" || !slug.trim())))
    throw new TypeError("Invalid slug.");
  if (config.type === "taxonomy") {
    const invalid = postFilters.find((key) => input[key] !== undefined);
    if (invalid) throw new Error("Taxonomy resource queries do not support " + invalid + ".");
    if (config.hierarchical === false && input.parent !== undefined)
      throw new Error("Non-hierarchical terms do not support parent.");
    if (input.hide_empty !== undefined && typeof input.hide_empty !== "boolean")
      throw new Error("hide_empty must be a boolean.");
  } else {
    if (input.post !== undefined || input.hide_empty !== undefined)
      throw new Error("Post queries do not support post or hide_empty.");
    if (!config.hierarchical && (input.parent !== undefined || input.parent_exclude !== undefined))
      throw new Error("Parent filters require a hierarchical type.");
    const states = Array.isArray(input.status) ? input.status : [input.status];
    if (input.status !== undefined && (!states.length || states.some((v) => typeof v !== "string" || !v.trim())))
      throw new TypeError("Invalid status.");
    assertDateTime(input.modified_after, "modified_after");
    assertDateTime(input.modified_before, "modified_before");
    if (typeof input.author === "number") assertPositiveId(input.author, "Author");
    else if (input.author !== undefined) {
      if (!input.author.length) throw new TypeError("Author must be a non-empty ID array.");
      assertUniquePositiveIds(input.author, "Author");
    }
    if (input.categories && !config.categoryField) throw new Error("Unsupported categories filter.");
    if (input.tags && !config.tagField) throw new Error("Unsupported tags filter.");
    if (input.orderby === "menu_order" && !config.supportsMenuOrder) throw new Error("Unsupported menu_order.");
    assertDateTime(input.after, "after");
    assertDateTime(input.before, "before");
  }
  return config;
}

/** 构造资源集合查询，并可覆盖分页窗口和编辑上下文。 */
export function buildResourceQuery(
  input: ResourceQueryInput,
  pagination?: { /** 页码，省略时使用服务器默认页。 */ page?: number; /** 每页记录数。 */ per_page?: number },
  editContext = false,
): QueryParameters {
  const config = getResourceTargetConfig(input.target);
  return compactObject({
    /** 一个或多个精确匹配的别名。 */
    slug: Array.isArray(input.slug) ? input.slug.join(",") : input.slug,
    /** 作者筛选。 */
    author: Array.isArray(input.author) ? input.author.join(",") : input.author,
    ...taxonomyFields(config, input, true),
    /** 排除指定作者。 */
    author_exclude: input.author_exclude?.join(","),
    /** 排除指定父级。 */
    parent_exclude: input.parent_exclude?.join(","),
    /** 修改日期的下限。 */
    modified_after: input.modified_after,
    /** 修改日期的上限。 */
    modified_before: input.modified_before,
    /** 限定指定文章的分类项。 */
    post: input.post,
    /** 排序方向。 */
    order: input.order,
    /** 排序字段。 */
    orderby: input.orderby,
    /** 排除指定文章。 */
    exclude: input.exclude?.join(","),
    /** 发布时间下限。 */
    after: input.after,
    /** 发布时间上限。 */
    before: input.before,
    search: input.search,
    status: Array.isArray(input.status) ? input.status.join(",") : input.status,
    include: input.include?.join(","),
    parent: input.parent,
    hide_empty: input.hide_empty,
    page: pagination?.page,
    per_page: pagination?.per_page,
    context: editContext ? "edit" : undefined,
  }) as QueryParameters;
}
