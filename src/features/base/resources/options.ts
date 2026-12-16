import {
  getResourceTargetConfig,
  type ResourceTarget,
  type ResourceConfig,
} from "../../../includes/rest/definitions.js";
import { collectionFields, validateCollection } from "../../../includes/rest/filters.js";
import { taxonomyFields } from "../../../includes/rest/taxonomy.js";
import type { ResourceQueryToolInput, ResourceListInput } from "./types.js";
import { validateFields } from "../../support/fields.js";
import { isJsonObject } from "../../../includes/objects.js";

/** 允许调用方选择的查询操作、导出选项和集合条件。 */
export interface WordPressQueryInput extends Pick<
  ResourceQueryToolInput,
  "operation" | "id" | "context" | "fields" | "outputFile" | "exportOnly" | "overwrite"
> {
  /** 指定完整响应。 */
  full?: boolean;
  /** 使用 REST 字段名的集合条件。 */
  query?: Record<string, unknown>;
}

/** 仅允许这些非筛选字段出现在顶层。 */
const options = new Set([
  "operation",
  "id",
  "context",
  "outputFile",
  "exportOnly",
  "overwrite",
  "full",
  "fields",
  "query",
]);

/** 按已注册的层级、排序与分类关联生成概览字段。 */
export function resourceOverview(config?: ResourceConfig): string[] {
  if (config?.type === "taxonomy") return ["id", "taxonomy", "name", "slug", "parent", "count", "link"];
  const fields = ["id", "type", "title", "slug", "status", "link", "modified", "featured_media"];
  if (!config) return fields;
  if (config.categoryField) fields.push(config.categoryField);
  if (config.tagField) fields.push(config.tagField);
  fields.push(...Object.values(config.taxonomies ?? {}));
  if (config.hierarchical) fields.push("parent");
  if (config.supportsMenuOrder) fields.push("menu_order");
  return fields;
}

/** 解析集合参数，动态分类字段只能来自当前资源。 */
function collection(input: WordPressQueryInput, target: ResourceTarget, config: ResourceConfig): ResourceListInput {
  for (const key of Object.keys(input)) if (!options.has(key)) throw new TypeError("Unexpected query field: " + key);
  if (input.query !== undefined && !isJsonObject(input.query)) throw new TypeError("query must be an object.");
  const aliases = new Map(Object.entries(config.taxonomies ?? {}).map(([name, field]) => [field, name]));
  const values: Record<string, unknown> = {};
  const dynamic: Record<string, unknown> = Object.create(null);
  const source = Object.entries(input.query ?? {});
  for (const [key, value] of source) {
    const path = "query." + key;
    const taxonomy = aliases.get(key);
    if (value === undefined || value === null) throw new TypeError("Invalid " + path);
    if (taxonomy) {
      dynamic[taxonomy] = value;
      continue;
    }
    if (!collectionFields.has(key)) throw new TypeError("Unsupported " + path);
    if (key === "search" && typeof value !== "string") throw new TypeError("Invalid " + path);
    if (key === "page" && (!Number.isSafeInteger(value) || Number(value) < 1)) throw new TypeError("Invalid " + path);
    if (key === "author" && typeof value !== "number" && !Array.isArray(value)) throw new TypeError("Invalid " + path);
    values[key] = value;
  }
  if (Object.keys(dynamic).length) {
    if (values.taxonomies !== undefined) throw new TypeError("Cannot mix query.taxonomies with REST taxonomy fields.");
    values.taxonomies = dynamic;
  }
  const result: ResourceListInput = { target, ...values };
  try {
    validateCollection(result);
    taxonomyFields(config, result, true);
  } catch (error) {
    if (input.query === undefined) throw error;
    const paths = source.map(([key]) => "query." + key).join(", ");
    throw new TypeError(paths + ": " + (error instanceof Error ? error.message : String(error)), { cause: error });
  }
  return result;
}

/** 统一处理列表、详情、计数与导出。仅导出时避免添加概览字段。 */
export function normalizeWordPressQuery(target: ResourceTarget, input: WordPressQueryInput): ResourceQueryToolInput {
  const config = getResourceTargetConfig(target);
  const { operation, id, context, outputFile, exportOnly, overwrite } = input;
  if (!["list", "get", "count"].includes(operation)) throw new TypeError("Invalid operation.");
  if (operation === "get" && input.query !== undefined) throw new TypeError("get does not accept query.");
  if (operation === "count" && (input.full !== undefined || input.fields !== undefined))
    throw new TypeError("count does not accept full or fields.");
  if (exportOnly !== undefined && typeof exportOnly !== "boolean") throw new TypeError("Invalid exportOnly.");
  if (overwrite !== undefined && typeof overwrite !== "boolean") throw new TypeError("Invalid overwrite.");
  const args = collection(input, target, config);
  if (input.full !== undefined && typeof input.full !== "boolean") throw new TypeError("full must be a boolean.");
  const full = input.full;
  const fields =
    validateFields(input) ?? (full || operation === "count" || exportOnly ? undefined : resourceOverview(config));
  return {
    ...args,
    operation,
    id,
    context,
    outputFile,
    exportOnly,
    overwrite,
    /** 仅导出保留显式字段以便服务层拒绝不适用组合。 */
    fields,
  };
}
