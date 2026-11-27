import { DEFAULT_API_ROOT } from "../../config/constants.js";
import { serializeQuery } from "../../core/utils/query.js";
import type { QueryParameters } from "../../core/transport/contracts.js";

/** 规范化站点根地址并拒绝 URL 内嵌凭据与非 HTTP 协议。 */
export function normalizeBaseUrl(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch (error) {
    throw new TypeError(`Invalid WordPress base URL: ${baseUrl}`, { cause: error });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError("WordPress base URL must use http or https.");
  }
  if (parsed.username || parsed.password) {
    throw new TypeError("WordPress base URL must not contain credentials.");
  }
  parsed.hash = "";
  parsed.search = "";
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed.toString().replace(/\/$/, "");
}

/** 规范化 REST API 根路径。 */
export function normalizeApiRoot(apiRoot: string = DEFAULT_API_ROOT): string {
  const trimmed = apiRoot.trim();
  if (!trimmed) throw new TypeError("API root must not be empty.");
  return `/${trimmed.replace(/^\/+|\/+$/g, "")}`;
}

/** 将站点地址、API 根路径、资源路径和查询参数组合成完整 URL。 */
export function buildRequestUrl(
  baseUrl: string,
  path: string,
  query?: QueryParameters,
  apiRoot: string = DEFAULT_API_ROOT
): string {
  const normalizedPath = path.trim().replace(/^\/+/, "");
  if (!normalizedPath) throw new TypeError("Request path must not be empty.");

  const url = new URL(`${normalizeBaseUrl(baseUrl)}${normalizeApiRoot(apiRoot)}/${normalizedPath}`);
  const queryString = serializeQuery(query);
  if (queryString) url.search = queryString;
  return url.toString();
}

