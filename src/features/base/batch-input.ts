import { isJsonObject, type JsonObject } from "../../includes/objects.js";
import { readJsonObjectArrayFile } from "../support/files/json.js";
import { assertUniquePositiveIds } from "../../includes/validation.js";

/** 内联批次的条目上限，文件导入仍按原有字节限制分块。 */
export const MAX_INLINE_ITEMS = 100;

/** 统一写入入口使用的参数，具体业务字段由资源或菜单服务校验。 */
interface WriteInput {
  /** 单条更新的目标编号。 */
  id?: number;
  /** 批量统一更新的目标编号。 */
  ids?: number[];
  /** 单条写入或批量统一更新的数据。 */
  data?: unknown;
  /** 内联差异化写入条目。 */
  items?: unknown[];
  /** 批量导入的文件路径。 */
  jsonFile?: string;
}

/** 判断是否指定批量来源，禁止无效批次回退为单条写入。 */
export function isBatchWrite(input: WriteInput): boolean {
  return input.ids !== undefined || input.items !== undefined || input.jsonFile !== undefined;
}

/** 校验内联数组的类型及条目数量，避免空批次或超限请求。 */
function assertInlineArray(value: unknown, field: string): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_INLINE_ITEMS)
    throw new TypeError(`${field} must contain 1-${MAX_INLINE_ITEMS} entries.`);
}

/** 校验统一更新或删除的目标编号，禁止重复提交同一目标。 */
export function validateBatchIds(ids: number[]): number[] {
  assertInlineArray(ids, "ids");
  assertUniquePositiveIds(ids, "ids");
  return ids;
}

/** 将唯一的批量来源转换为对象数组，所有条目仍需通过业务层的整批预校验。 */
export async function readWriteBatch(
  input: WriteInput,
  operation: "create" | "update",
  maxBytes: number,
): Promise<JsonObject[]> {
  const { id, ids, items, data, jsonFile } = input;
  if (id !== undefined || [ids, items, jsonFile].filter((value) => value !== undefined).length !== 1)
    throw new TypeError("Choose one batch source: ids with data, items, or jsonFile. Omit id.");
  if (ids !== undefined) {
    if (operation !== "update" || !isJsonObject(data)) throw new TypeError("ids requires update with shared data.");
    return validateBatchIds(ids).map((target) => ({ id: target, data }));
  }
  if (data !== undefined) throw new TypeError("Do not combine data with items or jsonFile.");
  if (jsonFile !== undefined)
    return readJsonObjectArrayFile(jsonFile, { maxBytes, minItems: 1, label: "Batch JSON file" });
  assertInlineArray(items, "items");
  if (!items.every(isJsonObject)) throw new TypeError("Each batch item must be an object.");
  return items;
}
