import type { QueryParameters, QueryPrimitive } from "../transport/contracts.js";

/** 将单个查询参数值追加到 URLSearchParams。 */
function appendQueryValue(parameters: URLSearchParams, key: string, value: QueryPrimitive): void {
  if (value === undefined || value === null) return;
  parameters.append(key, String(value));
}

/** 将查询参数对象序列化为不带问号前缀的查询字符串。 */
export function serializeQuery(query?: QueryParameters): string {
  if (!query) return "";

  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      for (const item of value) appendQueryValue(parameters, key, item);
    } else {
      appendQueryValue(parameters, key, value as QueryPrimitive);
    }
  }
  return parameters.toString();
}

