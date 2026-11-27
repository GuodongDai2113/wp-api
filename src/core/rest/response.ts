import type { ResponseType } from "../contracts/response.js";
import { CoreError } from "../errors/base-error.js";
import { NetworkError } from "../errors/network-error.js";
import { HttpError } from "../errors/http-error.js";
import { WordPressError } from "../errors/wordpress-error.js";
import type {
  RestResponse,
  ResponsePagination,
  WordPressErrorPayload,
} from "../contracts/response.js";
import { headersToRecord } from "../transport/headers.js";

/** 判断解析后的响应是否为标准 WordPress 错误对象。 */
function isWordPressErrorPayload(
  value: unknown,
): value is WordPressErrorPayload {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<WordPressErrorPayload>;
  return (
    typeof candidate.code === "string" && typeof candidate.message === "string"
  );
}

/** 将可选的十进制响应头解析为非负整数。 */
function parseCountHeader(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** 从 WordPress 标准响应头中提取分页信息。 */
export function parsePagination(
  headers: Headers,
): ResponsePagination | undefined {
  const total = parseCountHeader(headers.get("x-wp-total"));
  const totalPages = parseCountHeader(headers.get("x-wp-totalpages"));
  if (total === undefined && totalPages === undefined) return undefined;
  return {
    ...(total === undefined ? {} : { total }),
    ...(totalPages === undefined ? {} : { totalPages }),
  };
}

/** 在限定字节数内读取响应体，超限时主动取消流。 */
async function readResponseBytes(
  response: Response,
  maxResponseBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
    throw new TypeError("Response byte limit must be a positive safe integer.");
  }
  signal?.throwIfAborted();
  if (!response.body) return new Uint8Array();
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new CoreError(
      `WordPress response body exceeds ${maxResponseBytes} bytes.`,
      { code: "RESPONSE_TOO_LARGE" },
    );
  }
  const reader = response.body.getReader();
  /** 超时或外部取消时中断流读取，包含无法自行响应 Fetch 信号的流。 */
  const abortRead = (): void => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener("abort", abortRead, { once: true });
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      received += value.byteLength;
      if (received > maxResponseBytes) {
        void reader.cancel("response_too_large").catch(() => undefined);
        throw new CoreError(
          `WordPress response body exceeds ${maxResponseBytes} bytes.`,
          { code: "RESPONSE_TOO_LARGE" },
        );
      }
      chunks.push(value);
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof CoreError) throw error;
    throw new NetworkError("Unable to read the HTTP response body.", {
      cause: error,
    });
  } finally {
    signal?.removeEventListener("abort", abortRead);
    reader.releaseLock();
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** 根据内容类型和实际文本形态解析 HTTP 响应体。 */
async function parseBody(
  response: Response,
  maxResponseBytes: number,
  signal?: AbortSignal,
  responseType: ResponseType = "auto",
): Promise<unknown> {
  signal?.throwIfAborted();
  if (response.status === 204 || response.status === 205) return undefined;
  const bytes = await readResponseBytes(response, maxResponseBytes, signal);
  if (responseType === "bytes") return bytes;
  if (!bytes.byteLength) return undefined;
  const text = new TextDecoder().decode(bytes);
  if (responseType === "text") return text;

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (
    responseType === "auto" &&
    contentType &&
    !contentType.includes("json") &&
    !contentType.startsWith("text/") &&
    !contentType.includes("xml") &&
    !contentType.includes("javascript")
  )
    return bytes;
  const looksLikeJson = /^[\s]*[\[{]/.test(text);
  if (
    responseType === "json" ||
    contentType.includes("json") ||
    looksLikeJson
  ) {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (responseType === "json" || contentType.includes("json")) {
        throw new CoreError("The server returned invalid JSON.", {
          code: "INVALID_JSON_RESPONSE",
          cause: error,
        });
      }
    }
  }
  return text;
}

/** 解析原始 HTTP 响应并将非成功响应转换为统一异常。 */
export async function parseResponse<TData = unknown>(
  response: Response,
  maxResponseBytes = 25 * 1024 * 1024,
  signal?: AbortSignal,
  responseType: ResponseType = "auto",
): Promise<RestResponse<TData>> {
  if (!["auto", "json", "text", "bytes"].includes(responseType))
    throw new TypeError("Invalid response type.");
  if (response.status >= 300 && response.status < 400) {
    void response.body?.cancel().catch(() => undefined);
    throw new HttpError("WordPress REST requests do not follow redirects.", {
      status: response.status,
      statusText: response.statusText,
      code: "UNSAFE_REDIRECT",
      details: {
        url: response.url,
        location: response.headers.get("location"),
      },
    });
  }
  let data: unknown;
  try {
    data = await parseBody(
      response,
      maxResponseBytes,
      signal,
      response.ok ? responseType : "auto",
    );
  } catch (error) {
    if (
      response.ok ||
      !(error instanceof CoreError) ||
      error.code !== "INVALID_JSON_RESPONSE"
    )
      throw error;
    throw new HttpError(`HTTP request failed with status ${response.status}.`, {
      status: response.status,
      cause: error,
    });
  }
  if (!response.ok) {
    if (isWordPressErrorPayload(data)) {
      throw new WordPressError(data.message, {
        status: response.status,
        statusText: response.statusText,
        responseBody: data,
        wordpressCode: data.code,
        wordpressData: data.data,
        details: { url: response.url },
      });
    }
    throw new HttpError(`HTTP request failed with status ${response.status}.`, {
      status: response.status,
      statusText: response.statusText,
      responseBody: data,
      details: { url: response.url },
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
    ...(pagination ? { pagination } : {}),
  };
}
