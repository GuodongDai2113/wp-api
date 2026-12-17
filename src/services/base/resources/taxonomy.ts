import type { ResourceConfig } from "./definitions.js";
import { assertUniquePositiveIds } from "../../support/validation.js";
import { isJsonObject } from "../../support/objects.js";

/** 统一解析原生别名和动态分类法，仅写入当前资源允许的字段。 */
export function taxonomyBody(
  config: ResourceConfig,
  input: {
    /** 内置分类目录编号。 */
    categories?: number[];
    /** 内置标签编号。 */
    tags?: number[];
    /** 按原生分类法标识指定的关联编号。 */
    taxonomies?: Record<string, number[]>;
  },
): Record<string, number[]> {
  const mapping = new Map(Object.entries(config.taxonomies ?? {}));
  if (config.categoryField) mapping.set("category", config.categoryField);
  if (config.tagField) mapping.set("post_tag", config.tagField);
  const result: Record<string, number[]> = {};
  if (input.taxonomies !== undefined && (!isJsonObject(input.taxonomies) || !Object.keys(input.taxonomies).length))
    throw new TypeError("Expected a non-empty taxonomy map.");
  const values = Object.entries(input.taxonomies ?? {});
  if (input.categories !== undefined) values.push(["category", input.categories]);
  if (input.tags !== undefined) values.push(["post_tag", input.tags]);
  for (const [name, ids] of values) {
    const field = mapping.get(name);
    if (!field) throw new TypeError("Unsupported taxonomy: " + name);
    if (Object.hasOwn(result, field)) throw new TypeError("Duplicate taxonomy input: " + name);
    if (!Array.isArray(ids)) throw new TypeError("Invalid taxonomy IDs: " + name);
    assertUniquePositiveIds(ids, name);
    result[field] = ids;
  }
  return result;
}
