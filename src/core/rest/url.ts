import { DEFAULT_API_ROOT } from "../config/index.js";
import type { QueryParameters, QueryPrimitive } from "../contracts/request.js";

/** 将单个查询参数值追加到 URLSearchParams。 */
function appendQueryValue(
  parameters: URLSearchParams,
  key: string,
  value: QueryPrimitive,
): void {
  if (value === undefined || value === null) return;
  parameters.append(key, String(value));
}

/** 将查询参数序列化为查询字符串；数组使用 PHP 方括号语法，避免 WordPress 只接收最后一项。 */
export function serializeQuery(query?: QueryParameters): string {
  if (!query) return "";

  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      for (const item of value)
        appendQueryValue(
          parameters,
          key.endsWith("[]") ? key : `${key}[]`,
          item,
        );
    } else {
      appendQueryValue(parameters, key, value as QueryPrimitive);
    }
  }
  return parameters.toString();
}

/** 规范化站点根地址并拒绝 URL 内嵌凭据与非 HTTP 协议。 */
export function normalizeBaseUrl(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch (error) {
    throw new TypeError("Invalid WordPress base URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError("WordPress base URL must use http or https.");
  }
  if (parsed.username || parsed.password) {
    throw new TypeError("WordPress base URL must not contain credentials.");
  }
  if (parsed.search || parsed.hash) {
    throw new TypeError("WordPress base URL must not include a query string or fragment.");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed.toString().replace(/\/$/, "");
}

/** 将站点地址、API 根路径、资源路径和查询参数组合成完整 URL。 */
export function buildRequestUrl(
  baseUrl: string,
  path: string,
  query?: QueryParameters,
): string {
  const normalizedPath = normalizeRestPath(path);
  const root = `${normalizeBaseUrl(baseUrl)}${DEFAULT_API_ROOT}/`;
  const url = new URL(normalizedPath ? `${root}${normalizedPath}` : root);
  const queryString = serializeQuery(query);
  if (queryString) url.search = queryString;
  return url.toString();
}

/** 校验相对 REST 路径，拒绝绝对地址、查询串和能够逃逸 API 根目录的路径段。 */
export function normalizeRestPath(path: string): string {
  const trimmed = path.trim();
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.startsWith("//") ||
    /[?#\\\u0000-\u0020]/.test(trimmed)
  ) {
    throw new TypeError(
      "Request must use a relative path and separate query parameters.",
    );
  }
  const normalized = trimmed.replace(/^\//, "");
  for (const segment of normalized.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new TypeError("Request path contains invalid percent encoding.");
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      /[/\\?#\u0000-\u001f]/.test(decoded) ||
      /%[0-9a-f]{2}/i.test(decoded)
    ) {
      throw new TypeError("Request path must remain inside the REST API root.");
    }
  }
  return normalized;
}
