import type { ResourceConfig } from "./definitions.js";
import { assertUniquePositiveIds } from "../../support/validation.js";
import { isJsonObject } from "../../support/files/json.js";

/** 禁止分类关联覆盖原生字段、查询条件或内部对象属性。 */
const reserved = new Set([
  "id",
  "type",
  "title",
  "content",
  "excerpt",
  "meta",
  "slug",
  "parent",
  "status",
  "date",
  "date_gmt",
  "name",
  "description",
  "link",
  "modified",
  "featured_media",
  "menu_order",
  "author",
  "author_exclude",
  "include",
  "exclude",
  "order",
  "orderby",
  "page",
  "per_page",
  "context",
  "search",
  "after",
  "before",
  "modified_after",
  "modified_before",
  "parent_exclude",
  "hide_empty",
  "post",
  "_fields",
  "_embed",
  "rest_route",
  "constructor",
  "prototype",
  "__proto__",
]);

/** 在提交注册表之前检查能力和字段冲突，任何错误都不得留下部分注册的资源。 */
export function validateResourceFields(config: ResourceConfig): void {
  if (
    config.type === "taxonomy" &&
    ((config.deleteMode !== undefined && config.deleteMode !== "force") ||
      config.taxonomies !== undefined ||
      config.categoryField !== undefined ||
      config.tagField !== undefined ||
      config.supportsMenuOrder)
  )
    throw new TypeError("Taxonomy resources require permanent deletion and cannot declare post fields.");
  if (config.taxonomies !== undefined && !isJsonObject(config.taxonomies)) throw new TypeError("Invalid taxonomy map.");
  const fields = new Set<string>();
  for (const [name, field] of [
    ...Object.entries(config.taxonomies ?? {}),
    ...(config.categoryField === undefined ? [] : [["category", config.categoryField]]),
    ...(config.tagField === undefined ? [] : [["post_tag", config.tagField]]),
  ]) {
    if (
      !/^[A-Za-z0-9_-]+$/.test(name) ||
      Object.hasOwn(Object.prototype, name) ||
      typeof field !== "string" ||
      !/^[A-Za-z0-9_-]+$/.test(field) ||
      reserved.has(field)
    )
      throw new TypeError("Invalid or reserved taxonomy field: " + field);
    if (fields.has(field)) throw new Error("Duplicate taxonomy REST field: " + field);
    fields.add(field);
  }
  if (
    (config.categoryField && Object.hasOwn(config.taxonomies ?? {}, "category")) ||
    (config.tagField && Object.hasOwn(config.taxonomies ?? {}, "post_tag"))
  )
    throw new Error("Duplicate taxonomy identifier.");
}

/** 统一解析原生别名和动态分类法，仅写入当前资源允许的字段。 */
export function taxonomyFields(
  config: ResourceConfig,
  input: {
    /** 与原有分类参数兼容。 */
    categories?: number[];
    /** 与原有标签参数兼容。 */
    tags?: number[];
    /** 按原生分类法标识指定的关联编号。 */
    taxonomies?: Record<string, number[]>;
  },
  query: boolean,
): Record<string, number[] | string> {
  const mapping = new Map(Object.entries(config.taxonomies ?? {}));
  if (config.categoryField) mapping.set("category", config.categoryField);
  if (config.tagField) mapping.set("post_tag", config.tagField);
  const result: Record<string, number[] | string> = {};
  if (input.taxonomies !== undefined && (!isJsonObject(input.taxonomies) || !Object.keys(input.taxonomies).length))
    throw new TypeError("Expected a non-empty taxonomy map.");
  const values = Object.entries(input.taxonomies ?? {});
  if (input.categories !== undefined) values.push(["category", input.categories]);
  if (input.tags !== undefined) values.push(["post_tag", input.tags]);
  for (const [name, ids] of values) {
    const field = mapping.get(name);
    if (!field) throw new TypeError("Unsupported taxonomy: " + name);
    if (Object.hasOwn(result, field)) throw new TypeError("Duplicate taxonomy input: " + name);
    if (!Array.isArray(ids) || (query && !ids.length)) throw new TypeError("Invalid taxonomy IDs: " + name);
    assertUniquePositiveIds(ids, name);
    result[field] = query ? ids.join(",") : ids;
  }
  return result;
}
