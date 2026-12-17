import { taxonomyBody } from "./taxonomy.js";
import { assertOptionalNonNegativeId, assertDateTime, assertPositiveId } from "../../support/validation.js";
import { compactObject } from "../../support/objects.js";
import type { ResourceConfig } from "./definitions.js";
import type {
  PostBody as PostResourceBodyInput,
  TermBody as TaxonomyResourceBodyInput,
  ResourceBodyInput,
} from "@jellydai/wp-ts-sdk/includes";

/** 统一检查两类请求体中的可选字段。 */
type AnyResourceBodyInput = Partial<PostResourceBodyInput & TaxonomyResourceBodyInput>;

/** 两种控制器只接收各自的原生字段。 */
const postKeys = new Set<string>([
  "title",
  "content",
  "excerpt",
  "status",
  "slug",
  "parent",
  "menuOrder",
  "date",
  "dateGmt",
  "author",
  "commentStatus",
  "pingStatus",
  "password",
  "categories",
  "tags",
  "taxonomies",
  "meta",
  "featuredMedia",
] satisfies (keyof PostResourceBodyInput)[]);
/** 分类项控制器接收的原生字段。 */
const termKeys = new Set<string>([
  "name",
  "slug",
  "description",
  "parent",
  "meta",
] satisfies (keyof TaxonomyResourceBodyInput)[]);

/** 校验原生字段和已注册的文章、分类能力。 */
export function assertResourceBodyFields(config: ResourceConfig, input: AnyResourceBodyInput): void {
  const allowed = config.type === "post" ? postKeys : termKeys;
  const unsupportedFields = Object.keys(input).filter((key) => !allowed.has(key));
  if (config.type === "post") {
    if (input.parent !== undefined && !config.hierarchical) unsupportedFields.push("parent");
    if (input.tags !== undefined && !config.tagField) unsupportedFields.push("tags");
    if (input.menuOrder !== undefined && !config.supportsMenuOrder) unsupportedFields.push("menuOrder");
    if (input.categories !== undefined && !config.categoryField) unsupportedFields.push("categories");
  } else if (input.parent !== undefined && !config.hierarchical) unsupportedFields.push("parent");
  if (unsupportedFields.length > 0) {
    throw new Error(`Fields are not supported for ${config.wpName}: ${unsupportedFields.join(", ")}.`);
  }
}

/** 保留站点时间与 GMT 的语义，仅转换日期分隔符。 */
function normalizeDate(value?: string) {
  return typeof value === "string" ? value.replace(/^(\d{4}-\d\d-\d\d) /, "$1T") : value;
}

/** SDK 批量接口接收原生正文，已由 prepareResourceData 校验工具字段和文件输入。 */
export function buildResourceBody(
  config: ResourceConfig,
  input: ResourceBodyInput,
  create = false,
): Record<string, unknown> {
  const bodyInput = input as AnyResourceBodyInput;
  const { meta, content } = bodyInput;
  for (const key of ["title", "slug", "status", "content", "excerpt", "password", "name", "description"] as const) {
    if (bodyInput[key] !== undefined && typeof bodyInput[key] !== "string")
      throw new TypeError(key + " must be a string.");
  }
  for (const key of ["commentStatus", "pingStatus"] as const) {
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

  const author = bodyInput.author;
  if (author !== undefined) assertPositiveId(author, "Author");
  const date = normalizeDate(bodyInput.date);
  const dateGmt = normalizeDate(bodyInput.dateGmt);
  assertOptionalNonNegativeId(bodyInput.featuredMedia, "Featured media");
  assertOptionalNonNegativeId(bodyInput.parent, "Parent");
  if (bodyInput.menuOrder !== undefined && !Number.isSafeInteger(bodyInput.menuOrder))
    throw new TypeError("menuOrder must be an integer.");
  assertDateTime(date, "date");
  assertDateTime(dateGmt, "dateGmt");
  if (date !== undefined && dateGmt !== undefined) throw new TypeError("Use date or dateGmt, not both.");
  return compactObject({
    /** 文章作者。 */
    author,
    /** 评论开放状态。 */
    comment_status: bodyInput.commentStatus,
    /** 通告开放状态。 */
    ping_status: bodyInput.pingStatus,
    /** 文章访问密码。 */
    password: bodyInput.password,
    /** 站点本地时间。 */
    date,
    /** UTC 发布时间。 */
    date_gmt: dateGmt,
    /** 父页面编号。 */
    parent: bodyInput.parent,
    /** 页面显示顺序。 */
    menu_order: bodyInput.menuOrder,
    ...taxonomyBody(config, {
      categories: bodyInput.categories,
      tags: bodyInput.tags,
      taxonomies: bodyInput.taxonomies,
    }),
    title: bodyInput.title,
    slug: bodyInput.slug,
    status: bodyInput.status,
    excerpt: bodyInput.excerpt,
    content,
    featured_media: bodyInput.featuredMedia,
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
