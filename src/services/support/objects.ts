/** JSON 对象只接受非空且非数组的对象值。 */
export type JsonObject = Record<string, unknown>;

/** 排除原始值、空值和数组，供响应、请求以及本地文件共用。 */
export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 移除对象中值为 undefined 的字段，并保留空字符串、零、空数组等显式清空值。 */
export function compactObject<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<T>;
}

/** 仅还原 SDK 明确转换的字段，站点扩展字段保持不变。 */
export function nativeFields(row: object, keys: readonly string[]) {
  const result: JsonObject = { ...row };
  for (const key of keys) {
    if (!Object.hasOwn(row, key)) continue;
    const name = key.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
    result[name] = result[key];
    delete result[key];
  }
  return result;
}
