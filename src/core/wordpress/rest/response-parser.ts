import { HttpError } from "../../errors/http-error.js";
import { WordPressError } from "./wordpress-error.js";
import type {
  RestResponse,
  ResponsePagination,
  WordPressErrorPayload
} from "./contracts/response.js";
import { headersToRecord } from "../../utils/headers.js";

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

/** 在限定字节数内读取响应体，超限时主动取消流。 */
async function readResponseText(response: Response, maxResponseBytes: number): Promise<string> {
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
    throw new TypeError("Response byte limit must be a positive safe integer.");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
    throw new Error(`WordPress response body exceeds ${maxResponseBytes} bytes.`);
  }
  if (!response.body) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxResponseBytes) {
        await reader.cancel("response_too_large").catch(() => undefined);
        throw new Error(`WordPress response body exceeds ${maxResponseBytes} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** 根据内容类型和实际文本形态解析 HTTP 响应体。 */
async function parseBody(response: Response, maxResponseBytes: number): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  const text = await readResponseText(response, maxResponseBytes);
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
export async function parseResponse<TData = unknown>(
  response: Response,
  maxResponseBytes = 25 * 1024 * 1024
): Promise<RestResponse<TData>> {
  const data = await parseBody(response, maxResponseBytes);
  if (!response.ok) {
    if (response.status >= 300 && response.status < 400) {
      throw new HttpError("WordPress REST requests do not follow redirects.", {
        status: response.status,
        statusText: response.statusText,
        responseBody: data,
        code: "UNSAFE_REDIRECT",
        details: { url: response.url, location: response.headers.get("location") }
      });
    }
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
