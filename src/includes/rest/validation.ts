import { taxonomyFields } from "./taxonomy.js";
import { assertOptionalNonNegativeId, assertDateTime, assertPositiveId } from "../validation.js";
import { compactObject, isJsonObject } from "../objects.js";
import { resourceName, getResourceTargetConfig, type ResourceConfig, type ResourceTarget } from "./definitions.js";
import { type PostResourceBodyInput, type TaxonomyResourceBodyInput, type ResourceBodyInput } from "./types.js";

/** 校验 taxonomy ID 数组仅包含正安全整数，并允许空数组清空关联。 */
export function assertTaxonomyIds(ids: number[] | undefined, label: string): void {
  if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))) {
    throw new Error(`${label} must contain only positive integers.`);
  }
}

/** 统一检查两类请求体中的可选字段。 */
type AnyResourceBodyInput = Partial<PostResourceBodyInput & TaxonomyResourceBodyInput>;

/** 两种控制器只接收各自的原生字段。 */
const postKeys = new Set<string>([
  "post_title",
  "post_content",
  "post_excerpt",
  "post_status",
  "post_name",
  "post_parent",
  "menu_order",
  "post_date",
  "post_date_gmt",
  "post_author",
  "comment_status",
  "ping_status",
  "post_password",
  "post_category",
  "tags_input",
  "tax_input",
  "meta_input",
  "featured_media",
] satisfies (keyof PostResourceBodyInput)[]);
/** 分类项控制器接收的原生字段。 */
const termKeys = new Set<string>([
  "name",
  "slug",
  "description",
  "parent",
  "meta_input",
] satisfies (keyof TaxonomyResourceBodyInput)[]);

/** 校验原生字段和已注册的文章、分类能力。 */
export function assertResourceBodyFields(target: ResourceTarget, input: AnyResourceBodyInput): void {
  const config = getResourceTargetConfig(target);
  const allowed = config.type === "post" ? postKeys : termKeys;
  const unsupportedFields = Object.keys(input).filter((key) => !allowed.has(key));
  if (config.type === "post") {
    if (input.post_parent !== undefined && !config.hierarchical) unsupportedFields.push("post_parent");
    if (input.tags_input !== undefined && !config.tagField) unsupportedFields.push("tags_input");
    if (input.menu_order !== undefined && !config.supportsMenuOrder) unsupportedFields.push("menu_order");
    if (input.post_category !== undefined && !config.categoryField) unsupportedFields.push("post_category");
  } else if (input.parent !== undefined && !config.hierarchical) unsupportedFields.push("parent");
  if (unsupportedFields.length > 0) {
    throw new Error(`Fields are not supported for ${resourceName(target)}: ${unsupportedFields.join(", ")}.`);
  }
}

/** 保留站点时间与 GMT 的语义，仅转换日期分隔符。 */
function normalizeDate(value?: string) {
  return typeof value === "string" ? value.replace(/^(\d{4}-\d\d-\d\d) /, "$1T") : value;
}

/** 校验内联数据并转换为 WordPress REST 请求体。 */
export function buildResourceBody(
  target: ResourceTarget,
  input: ResourceBodyInput,
  create = false,
): Record<string, unknown> {
  const bodyInput = input as AnyResourceBodyInput;
  assertResourceBodyFields(target, bodyInput);
  const config = getResourceTargetConfig(target);
  const { meta_input: meta, post_content: content } = bodyInput;
  if (meta !== undefined && !isJsonObject(meta)) throw new TypeError("meta must be a JSON object.");
  for (const key of [
    "post_title",
    "post_name",
    "post_status",
    "post_content",
    "post_excerpt",
    "post_password",
    "name",
    "slug",
    "description",
  ] as const) {
    if (bodyInput[key] !== undefined && typeof bodyInput[key] !== "string")
      throw new TypeError(key + " must be a string.");
  }
  for (const key of ["comment_status", "ping_status"] as const) {
    const value = bodyInput[key];
    if (value !== undefined && value !== "open" && value !== "closed") throw new TypeError("Invalid " + key);
  }

  if (config.type === "taxonomy") {
    if (create && (typeof bodyInput.name !== "string" || !bodyInput.name.trim()))
      throw new TypeError("Term creation requires a non-blank name.");
    assertOptionalNonNegativeId(bodyInput.parent, "Parent");
    return compactObject({
      name: bodyInput.name,
      slug: bodyInput.slug,
      description: bodyInput.description,
      parent: bodyInput.parent,
      meta,
    });
  }

  const author =
    typeof bodyInput.post_author === "string" && /^\d+$/.test(bodyInput.post_author)
      ? Number(bodyInput.post_author)
      : bodyInput.post_author;
  if (author !== undefined) assertPositiveId(author, "Author");
  const date = normalizeDate(bodyInput.post_date);
  const dateGmt = normalizeDate(bodyInput.post_date_gmt);
  assertOptionalNonNegativeId(bodyInput.featured_media, "Featured media");
  assertTaxonomyIds(bodyInput.post_category, "Categories");
  assertTaxonomyIds(bodyInput.tags_input, "Tags");
  assertOptionalNonNegativeId(bodyInput.post_parent, "Parent");
  if (bodyInput.menu_order !== undefined && !Number.isSafeInteger(bodyInput.menu_order))
    throw new TypeError("menuOrder must be an integer.");
  assertDateTime(date, "date");
  assertDateTime(dateGmt, "dateGmt");
  if (date !== undefined && dateGmt !== undefined) throw new TypeError("Use date or dateGmt, not both.");
  return compactObject({
    /** 文章作者。 */
    author,
    /** 评论开放状态。 */
    comment_status: bodyInput.comment_status,
    /** 通告开放状态。 */
    ping_status: bodyInput.ping_status,
    /** 文章访问密码。 */
    password: bodyInput.post_password,
    /** 站点本地时间。 */
    date,
    /** UTC 发布时间。 */
    date_gmt: dateGmt,
    /** 父页面编号。 */
    parent: bodyInput.post_parent,
    /** 页面显示顺序。 */
    menu_order: bodyInput.menu_order,
    ...taxonomyFields(
      config,
      { categories: bodyInput.post_category, tags: bodyInput.tags_input, taxonomies: bodyInput.tax_input },
      false,
    ),
    title: bodyInput.post_title,
    slug: bodyInput.post_name,
    status: bodyInput.post_status,
    excerpt: bodyInput.post_excerpt,
    content,
    featured_media: bodyInput.featured_media,
    meta,
  });
}

/** 将删除意图转换为原生 REST 参数。分类项没有回收站，文章默认移入回收站。 */
export function resolveDeleteForce(config: ResourceConfig, force?: boolean): boolean {
  if (config.type === "taxonomy") {
    if (force === false) throw new TypeError("Terms cannot be trashed. Omit force for permanent deletion.");
    return true;
  }
  return force === true;
}
