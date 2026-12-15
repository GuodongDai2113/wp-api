import { taxonomyFields } from "./taxonomy.js";
import { compactObject } from "../../support/objects.js";
import { getResourceTargetConfig } from "./definitions.js";
import { type QueryParameters } from "../../../core/index.js";
import { assertPerPage, assertPositiveId, assertUniquePositiveIds } from "../../support/validation.js";
import { POST_ORDER_FIELDS, TERM_ORDER_FIELDS, type ResourceQueryInput, type ResourceCountInput } from "./types.js";
import { assertOptionalNonNegativeId, assertDateTime } from "./validation.js";

/** 仅文章类型支持的集合筛选字段。 */
export const postFilters = [
  "status",
  "author",
  "taxonomies",
  "categories",
  "tags",
  "authorExclude",
  "parentExclude",
  "modifiedAfter",
  "modifiedBefore",
  "after",
  "before",
] as const;

/** 计数、分页及全量导出共用相同的筛选约束。 */
export function validateCollection(input: ResourceCountInput) {
  const config = getResourceTargetConfig(input.target);
  assertPerPage(input.perPage);
  for (const key of ["include", "exclude", "authorExclude", "parentExclude"] as const) {
    if (input[key]?.length === 0) throw new TypeError(key + " must not be empty.");
    assertUniquePositiveIds(input[key], key);
  }
  if (input.order !== undefined && !["asc", "desc"].includes(input.order)) throw new TypeError("Invalid order.");
  const allowed: readonly string[] = config.type === "post" ? POST_ORDER_FIELDS : TERM_ORDER_FIELDS;
  if (input.orderBy !== undefined && !allowed.includes(input.orderBy)) throw new TypeError("Invalid orderBy.");
  if (input.orderBy === "relevance" && !input.search?.trim()) throw new TypeError("Relevance requires search.");
  if (input.orderBy === "include" && !input.include) throw new TypeError("Ordering by include requires include.");
  if (input.orderBy === "include_slugs" && !input.slug) throw new TypeError("Ordering by include_slugs requires slug.");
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
    if (input.hideEmpty !== undefined && typeof input.hideEmpty !== "boolean")
      throw new Error("hideEmpty must be a boolean.");
  } else {
    if (input.post !== undefined || input.hideEmpty !== undefined)
      throw new Error("Post queries do not support post or hideEmpty.");
    if (!config.hierarchical && (input.parent !== undefined || input.parentExclude !== undefined))
      throw new Error("Parent filters require a hierarchical type.");
    const states = Array.isArray(input.status) ? input.status : [input.status];
    if (input.status !== undefined && (!states.length || states.some((v) => typeof v !== "string" || !v.trim())))
      throw new TypeError("Invalid status.");
    assertDateTime(input.modifiedAfter, "modifiedAfter");
    assertDateTime(input.modifiedBefore, "modifiedBefore");
    if (typeof input.author === "number") assertPositiveId(input.author, "Author");
    else if (input.author !== undefined) {
      if (!input.author.length) throw new TypeError("Author must be a non-empty ID array.");
      assertUniquePositiveIds(input.author, "Author");
    }
    if (input.categories && !config.categoryField) throw new Error("Unsupported categories filter.");
    if (input.tags && !config.tagField) throw new Error("Unsupported tags filter.");
    if (input.orderBy === "menu_order" && !config.supportsMenuOrder) throw new Error("Unsupported menu_order.");
    assertDateTime(input.after, "after");
    assertDateTime(input.before, "before");
  }
  return config;
}

/** 构造资源集合查询，并可覆盖分页窗口和编辑上下文。 */
export function buildResourceQuery(
  input: ResourceQueryInput,
  pagination?: { page: number; perPage: number },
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
    author_exclude: input.authorExclude?.join(","),
    /** 排除指定父级。 */
    parent_exclude: input.parentExclude?.join(","),
    /** 修改日期的下限。 */
    modified_after: input.modifiedAfter,
    /** 修改日期的上限。 */
    modified_before: input.modifiedBefore,
    /** 限定指定文章的分类项。 */
    post: input.post,
    /** 排序方向。 */
    order: input.order,
    /** 排序字段。 */
    orderby: input.orderBy,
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
    hide_empty: input.hideEmpty,
    page: pagination?.page,
    per_page: pagination?.perPage,
    context: editContext ? "edit" : undefined,
  }) as QueryParameters;
}
