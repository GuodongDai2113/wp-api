import { taxonomyFields } from "./taxonomy.js";
import { compactObject } from "../../support/objects.js";
import { resolveContentInput } from "./input.js";
import { convertHtmlToGutenberg } from "../../support/content-utils/gutenberg.js";
import { isJsonObject, readJsonObjectFile } from "../../support/files/json.js";
import { getResourceTargetConfig, type ResourceConfig, type ResourceTarget } from "./definitions.js";
import { type PostResourceBodyInput, type TaxonomyResourceBodyInput, type ResourceBodyInput } from "./types.js";

/** 校验可清空 ID 是非负安全整数。 */
export function assertOptionalNonNegativeId(id: number | undefined, label: string): void {
  if (id !== undefined && (!Number.isSafeInteger(id) || id < 0)) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
}

/** 校验 taxonomy ID 数组仅包含正安全整数，并允许空数组清空关联。 */
export function assertTaxonomyIds(ids: number[] | undefined, label: string): void {
  if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))) {
    throw new Error(`${label} must contain only positive integers.`);
  }
}

/** 判断未知值是否为普通 JSON 对象。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value);
}

/** Handler 内部用于统一读取两类可选字段的宽松资源数据。 */
export type AnyResourceBodyInput = Partial<PostResourceBodyInput & TaxonomyResourceBodyInput>;

/** 解析内联或文件形式的 WordPress REST meta。 */
async function resolveResourceMeta(input: AnyResourceBodyInput): Promise<Record<string, unknown> | undefined> {
  if (input.meta !== undefined && input.metaFile !== undefined) {
    throw new Error("Provide either meta or metaFile, not both.");
  }
  if (input.meta !== undefined) {
    if (!isRecord(input.meta)) {
      throw new Error("meta must be a JSON object.");
    }
    return input.meta;
  }
  if (input.metaFile === undefined) {
    return undefined;
  }
  return readJsonObjectFile(input.metaFile, { label: "Meta file" });
}

/** 返回输入中所有显式提供的字段名称。 */
function findProvidedFields(input: AnyResourceBodyInput, fields: readonly (keyof AnyResourceBodyInput)[]): string[] {
  return fields.filter((field) => input[field] !== undefined);
}

/** 校验资源写入字段与内容或 taxonomy 类型一致。 */
function assertResourceBodyFields(target: ResourceTarget, input: AnyResourceBodyInput): void {
  const config = getResourceTargetConfig(target);
  const unsupportedFields =
    config.type === "taxonomy"
      ? findProvidedFields(input, [
          "title",
          "status",
          "excerpt",
          "content",
          "contentFile",
          "gutenberg",
          "featuredMedia",
          "taxonomies",
          "categories",
          "tags",
          "date",
          "dateGmt",
          "menuOrder",
        ])
      : findProvidedFields(input, ["name", "description"]);
  if (input.parent !== undefined && !(config.hierarchical ?? config.type === "taxonomy"))
    unsupportedFields.push("parent");

  if (config.type === "post") {
    if (input.tags !== undefined && !config.tagField) unsupportedFields.push("tags");
    if (input.menuOrder !== undefined && !config.supportsMenuOrder) unsupportedFields.push("menuOrder");
    if (!config.categoryField && input.categories !== undefined) {
      unsupportedFields.push("categories");
    }
  }
  if (unsupportedFields.length > 0) {
    throw new Error(`Fields are not supported for ${target.resource}: ${unsupportedFields.join(", ")}.`);
  }
}

/** 把 MCP 资源写入字段转换为 WordPress REST 请求体。 */
export async function buildResourceBody(
  target: ResourceTarget,
  input: ResourceBodyInput,
  create = false,
): Promise<Record<string, unknown>> {
  const bodyInput = input as AnyResourceBodyInput;
  assertResourceBodyFields(target, bodyInput);
  const config = getResourceTargetConfig(target);
  const meta = await resolveResourceMeta(bodyInput);
  if (meta) config.validateMeta?.(structuredClone(meta));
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

  assertOptionalNonNegativeId(bodyInput.featuredMedia, "Featured media");
  assertTaxonomyIds(bodyInput.categories, "Categories");
  assertTaxonomyIds(bodyInput.tags, "Tags");
  assertOptionalNonNegativeId(bodyInput.parent, "Parent");
  if (bodyInput.menuOrder !== undefined && !Number.isSafeInteger(bodyInput.menuOrder))
    throw new TypeError("menuOrder must be an integer.");
  assertDateTime(bodyInput.date, "date");
  assertDateTime(bodyInput.dateGmt, "dateGmt");
  if (bodyInput.date !== undefined && bodyInput.dateGmt !== undefined)
    throw new TypeError("Use date or dateGmt, not both.");
  const resolvedContent = await resolveContentInput({ content: bodyInput.content, contentFile: bodyInput.contentFile });
  const content =
    resolvedContent === undefined
      ? undefined
      : bodyInput.gutenberg
        ? convertHtmlToGutenberg(resolvedContent)
        : resolvedContent;

  return compactObject({
    /** 站点本地时间。 */
    date: bodyInput.date,
    /** UTC 发布时间。 */
    date_gmt: bodyInput.dateGmt,
    /** 父页面编号。 */
    parent: bodyInput.parent,
    /** 页面显示顺序。 */
    menu_order: bodyInput.menuOrder,
    ...taxonomyFields(config, bodyInput, false),
    title: bodyInput.title,
    slug: bodyInput.slug,
    status: bodyInput.status,
    excerpt: bodyInput.excerpt,
    content,
    featured_media: bodyInput.featuredMedia,
    meta,
  });
}

/** 验证 WordPress 使用的 ISO 时间，避免无效日期被自动滚动到下个月。 */
export function assertDateTime(value: unknown, label: string): void {
  if (value === undefined) return;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw new TypeError(label + " must be an ISO 8601 date-time.");
}

/** 将删除意图转换为原生 REST 参数。分类项没有回收站，文章类型沿用原有删除策略。 */
export function resolveDeleteForce(config: ResourceConfig, force?: boolean): boolean {
  if (config.type === "taxonomy") {
    if (force === false) throw new TypeError("Terms cannot be trashed. Omit force for permanent deletion.");
    return true;
  }
  if (config.deleteMode === "force" && force !== true)
    throw new TypeError("This post type requires force=true for permanent deletion.");
  return force === true;
}
