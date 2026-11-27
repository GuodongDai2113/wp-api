import { HttpError } from "../../core/errors/http-error.js";
import { WordPressError } from "./wordpress-error.js";
import type {
  RestResponse,
  ResponsePagination,
  WordPressErrorPayload
} from "./contracts/response.js";
import { headersToRecord } from "../../core/utils/headers.js";

/** 判断解析后的响应是否为标准 WordPress 错误对象。 */
function isWordPressErrorPayload(value: unknown): value is WordPressErrorPayload {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<WordPressErrorPayload>;
  return typeof candidate.code === "string" && typeof candidate.message === "string";
}

/** 将可选的十进制响应头解析为非负整数。 */
function parseCountHeader(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** 从 WordPress 标准响应头中提取分页信息。 */
function parsePagination(headers: Headers): ResponsePagination | undefined {
  const total = parseCountHeader(headers.get("x-wp-total"));
  const totalPages = parseCountHeader(headers.get("x-wp-totalpages"));
  if (total === undefined && totalPages === undefined) return undefined;
  return { ...(total === undefined ? {} : { total }), ...(totalPages === undefined ? {} : { totalPages }) };
}

/** 根据内容类型和实际文本形态解析 HTTP 响应体。 */
async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  const text = await response.text();
  if (!text) return undefined;

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const looksLikeJson = /^[\s]*[\[{]/.test(text);
  if (contentType.includes("json") || looksLikeJson) {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (contentType.includes("json")) {
        throw new TypeError("The server returned invalid JSON.", { cause: error });
      }
    }
  }
  return text;
}

/** 解析原始 HTTP 响应并将非成功响应转换为统一异常。 */
export async function parseResponse<TData = unknown>(response: Response): Promise<RestResponse<TData>> {
  const data = await parseBody(response);
  if (!response.ok) {
    if (isWordPressErrorPayload(data)) {
      throw new WordPressError(data.message, {
        status: response.status,
        statusText: response.statusText,
        responseBody: data,
        wordpressCode: data.code,
        wordpressData: data.data,
        details: { url: response.url }
      });
    }
    throw new HttpError(`HTTP request failed with status ${response.status}.`, {
      status: response.status,
      statusText: response.statusText,
      responseBody: data,
      details: { url: response.url }
    });
  }

  const pagination = parsePagination(response.headers);
  return {
    status: response.status,
    statusText: response.statusText,
    ok: response.ok,
    url: response.url,
    headers: headersToRecord(response.headers),
    data: data as TData,
    ...(pagination ? { pagination } : {})
  };
}

/** WordPress REST 响应解析。 */
