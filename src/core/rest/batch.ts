import { normalizeRestPath, serializeQuery } from "./url.js";
import { parsePagination } from "./response.js";
import { CoreError } from "../errors/base-error.js";
import { HttpError } from "../errors/http-error.js";
import { WordPressError } from "../errors/wordpress-error.js";
import type {
  BatchOptions,
  BatchRequestItem,
  BatchResult,
  BatchResultItem,
  WordPressBatchRequestBody,
  WordPressBatchResponseBody,
  WordPressBatchSubrequest,
  WordPressBatchSubresponse,
} from "../contracts/batch.js";
import type { RestRequest } from "../contracts/request.js";
import type { RestResponse, WordPressErrorPayload } from "../contracts/response.js";
import { hasHeader } from "../transport/headers.js";

/** WordPress 原生批量接口相对于 wp-json 根目录的路径。 */
export const WORDPRESS_BATCH_ENDPOINT = "batch/v1";

/** 判断值是否为不带特殊原型的普通 JSON 对象。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 判断子响应数据是否为标准 WordPress 错误对象。 */
function isWordPressErrorPayload(value: unknown): value is WordPressErrorPayload {
  if (!isPlainObject(value)) return false;
  return typeof value.code === "string" && typeof value.message === "string";
}

/** 将子请求体复制为可安全放入批量 JSON 载荷的普通对象。 */
function normalizeBatchBody(body: unknown): Readonly<Record<string, unknown>> | undefined {
  if (body === undefined) return undefined;
  if (!isPlainObject(body)) {
    throw new TypeError("WordPress batch subrequest body must be a plain JSON object.");
  }

  try {
    return JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
  } catch (error) {
    throw new TypeError("WordPress batch subrequest body must be JSON serializable.", { cause: error });
  }
}

/** 将通信请求路径和查询参数转换为 WordPress 批量接口要求的相对路径。 */
function buildSubrequestPath(item: BatchRequestItem): string {
  const path = item.request.path.trim();
  if (!path) throw new TypeError(`Batch item ${item.id} request path must not be empty.`);
  const query = serializeQuery(item.request.query);
  return `/${normalizeRestPath(path)}${query ? `?${query}` : ""}`;
}

/** 将单个通信请求转换为 WordPress batch/v1 子请求。 */
function buildSubrequest(item: BatchRequestItem): WordPressBatchSubrequest {
  const { request } = item;
  if (
    request.signal ||
    request.timeoutMs !== undefined ||
    request.retryAttempts !== undefined ||
    request.maxResponseBytes !== undefined ||
    request.responseType !== undefined ||
    request.bodyFormat === "raw"
  ) {
    throw new TypeError(
      `Batch item ${item.id} cannot define signal, timeoutMs, or retryAttempts; configure them on BatchOptions.`,
    );
  }
  if (request.headers && hasHeader(request.headers, "authorization")) {
    throw new TypeError(`Batch item ${item.id} cannot define an Authorization header.`);
  }
  if ((request.method === "GET" || request.method === "HEAD") && request.body !== undefined) {
    throw new TypeError(`Batch item ${item.id} ${request.method} request must not contain a body.`);
  }

  if (!["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"].includes(request.method))
    throw new TypeError("Unsupported batch HTTP method.");
  const body = normalizeBatchBody(request.body);
  return {
    method: request.method,
    path: buildSubrequestPath(item),
    ...(request.headers ? { headers: request.headers } : {}),
    ...(body ? { body } : {}),
  };
}

/** 校验批量项标识并拒绝会导致结果无法关联的重复 ID。 */
function assertUniqueItemIds(items: readonly BatchRequestItem[]): void {
  const ids = new Set<string>();
  for (const item of items) {
    if (!item.id.trim()) throw new TypeError("Batch item ID must not be empty.");
    if (ids.has(item.id)) throw new TypeError(`Duplicate batch item ID: ${item.id}`);
    ids.add(item.id);
  }
}

/** 构建只向 WordPress batch/v1 发送一次的通信请求。 */
export function createBatchRequest(
  items: readonly BatchRequestItem[],
  options: BatchOptions = {},
): RestRequest<WordPressBatchRequestBody> {
  if (items.length === 0) throw new TypeError("WordPress batch request must contain at least one item.");
  assertUniqueItemIds(items);
  if (options.retryAttempts !== undefined && options.retryAttempts !== 0)
    throw new TypeError("Batch requests cannot be retried automatically.");
  if (options.validation !== undefined && !["normal", "require-all-validate"].includes(options.validation))
    throw new TypeError("Invalid batch validation mode.");
  const authenticated = items[0].request.authenticated !== false;
  if (items.some((item) => (item.request.authenticated !== false) !== authenticated)) {
    throw new TypeError("Batch items must share the same authentication mode.");
  }

  const body: WordPressBatchRequestBody = {
    requests: items.map(buildSubrequest),
    ...(options.validation && options.validation !== "normal" ? { validation: options.validation } : {}),
  };

  return {
    method: "POST",
    path: WORDPRESS_BATCH_ENDPOINT,
    body,
    authenticated,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    retryAttempts: 0,
    ...(options.maxResponseBytes === undefined ? {} : { maxResponseBytes: options.maxResponseBytes }),
    ...(options.signal ? { signal: options.signal } : {}),
  };
}

/** 将 WordPress 子响应头转换为通信响应使用的字符串请求头。 */
function normalizeSubresponseHeaders(headers: WordPressBatchSubresponse["headers"]): Readonly<Record<string, string>> {
  const normalized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (typeof value !== "string" && (!Array.isArray(value) || value.some((entry) => typeof entry !== "string"))) {
      throw new CoreError("Invalid batch response headers.", {
        code: "INVALID_BATCH_RESPONSE",
      });
    }
    normalized[name.toLowerCase()] = typeof value === "string" ? value : value.join(", ");
  }
  return Object.freeze(normalized);
}

/** 根据批量接口地址推导单个子请求的完整响应地址。 */
function resolveSubresponseUrl(batchUrl: string, item: BatchRequestItem): string {
  try {
    const url = new URL(batchUrl);
    url.pathname = url.pathname.replace(/\/batch\/v1\/?$/, buildSubrequestPath(item).split("?")[0]);
    url.search = serializeQuery(item.request.query);
    return url.toString();
  } catch {
    return buildSubrequestPath(item);
  }
}

/** 将失败子响应转换为统一的 WordPress 或 HTTP 异常。 */
function createSubresponseError(subresponse: WordPressBatchSubresponse, url: string): HttpError {
  if (isWordPressErrorPayload(subresponse.body)) {
    return new WordPressError(subresponse.body.message, {
      status: subresponse.status,
      responseBody: subresponse.body,
      wordpressCode: subresponse.body.code,
      wordpressData: subresponse.body.data,
      details: { url },
    });
  }
  return new HttpError(`Batch subrequest failed with status ${subresponse.status}.`, {
    status: subresponse.status,
    responseBody: subresponse.body,
    details: { url },
  });
}

/** 将成功子响应转换为通信层统一响应。 */
function createSuccessfulSubresponse<TData>(
  item: BatchRequestItem,
  subresponse: WordPressBatchSubresponse,
  batchUrl: string,
): RestResponse<TData> {
  const headers = normalizeSubresponseHeaders(subresponse.headers);
  const pagination = parsePagination(new Headers(headers));
  return {
    status: subresponse.status,
    statusText: "",
    ok: true,
    url: resolveSubresponseUrl(batchUrl, item),
    headers,
    ...(pagination ? { pagination } : {}),
    data: subresponse.body as TData,
  };
}

/** 将 batch/v1 响应按输入顺序解析为逐项成功或失败结果。 */
export function parseBatchResponse<TData = unknown>(
  items: readonly BatchRequestItem[],
  response: RestResponse<WordPressBatchResponseBody>,
): BatchResult<TData> {
  const subresponses = response.data?.responses;
  if (!Array.isArray(subresponses) || subresponses.length !== items.length) {
    throw new CoreError("WordPress batch response does not match the submitted request count.", {
      code: "INVALID_BATCH_RESPONSE",
      details: {
        expected: items.length,
        received: Array.isArray(subresponses) ? subresponses.length : null,
      },
    });
  }

  const results: BatchResultItem<TData>[] = subresponses.map((subresponse, index) => {
    const item = items[index];
    const url = resolveSubresponseUrl(response.url, item);
    if (subresponse === null && response.data.failed === "validation") {
      return {
        id: item.id,
        state: "failed",
        error: new CoreError("Batch validation prevented this item from executing.", {
          code: "BATCH_VALIDATION_ABORTED",
        }),
      };
    }
    if (!subresponse || typeof subresponse !== "object") {
      throw new CoreError("Invalid batch subresponse.", {
        code: "INVALID_BATCH_RESPONSE",
        details: { index },
      });
    }
    if (!Number.isSafeInteger(subresponse.status) || subresponse.status < 100 || subresponse.status > 599) {
      throw new CoreError("WordPress batch response contains an invalid subresponse status.", {
        code: "INVALID_BATCH_RESPONSE",
        details: { index, status: subresponse.status },
      });
    }
    if (subresponse.status >= 200 && subresponse.status < 300) {
      return {
        id: item.id,
        state: "succeeded",
        response: createSuccessfulSubresponse<TData>(item, subresponse, response.url),
      };
    }
    return {
      id: item.id,
      state: "failed",
      error: createSubresponseError(subresponse, url),
    };
  });

  return {
    items: results,
    succeeded: results.filter((item) => item.state === "succeeded").length,
    failed: results.filter((item) => item.state === "failed").length,
  };
}

/** WordPress batch/v1 默认支持的单批最大子请求数。 */
const WORDPRESS_BATCH_SIZE = 25;

/** 调用方根据站点和业务约束提供的批量请求字节上限。 */
export interface BatchLimits {
  /** 每个请求体允许的最大字节数。 */
  requestBytes: number;
  /** 所有请求体累计允许的最大字节数。 */
  totalBytes: number;
}

/** 用 UTF-8 编码计算实际发送的 JSON 字节数。 */
const encoder = new TextEncoder();
/** 空 WordPress batch/v1 请求包装的序列化字节数。 */
const EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES = encoder.encode(JSON.stringify({ requests: [] })).byteLength;

/** 同时按条目数和序列化字节数校验并切分 WordPress batch 子请求。 */
export function chunkBatchEntries<TEntry extends { /** 待编码的子请求。 */ request: RestRequest }>(
  entries: readonly TEntry[],
  label: string,
  limits: BatchLimits,
): TEntry[][] {
  if (![limits.requestBytes, limits.totalBytes].every((size) => Number.isSafeInteger(size) && size > 0))
    throw new TypeError("Invalid batch limits.");
  const authenticated = entries[0]?.request.authenticated !== false;
  const chunks: TEntry[][] = [];
  let chunk: TEntry[] = [];
  let chunkBytes = EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES;
  let totalPayloadBytes = 0;

  for (const [index, entry] of entries.entries()) {
    if ((entry.request.authenticated !== false) !== authenticated)
      throw new TypeError("Batch items must share the same authentication mode.");
    const requestBytes = encoder.encode(
      JSON.stringify(buildSubrequest({ id: String(index), request: entry.request })),
    ).byteLength;
    if (EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES + requestBytes > limits.requestBytes) {
      throw new Error(
        `${label} item ${index + 1} exceeds the maximum batch request size of ${limits.requestBytes} bytes.`,
      );
    }

    const additionBytes = requestBytes + (chunk.length === 0 ? 0 : 1);
    if (chunk.length >= WORDPRESS_BATCH_SIZE || chunkBytes + additionBytes > limits.requestBytes) {
      chunks.push(chunk);
      totalPayloadBytes += chunkBytes;
      chunk = [];
      chunkBytes = EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES;
    }
    chunkBytes += requestBytes + (chunk.length === 0 ? 0 : 1);
    chunk.push(entry);
  }

  if (chunk.length > 0) {
    chunks.push(chunk);
    totalPayloadBytes += chunkBytes;
  }
  if (totalPayloadBytes > limits.totalBytes) {
    throw new Error(`${label} exceeds the maximum total batch size of ${limits.totalBytes} bytes.`);
  }
  return chunks;
}

/** 将批量结果转换为可供上层判断的响应，未执行返回空值，无法确认返回 undefined。 */
export function batchItemResponse(item: BatchResultItem): WordPressBatchSubresponse | null | undefined {
  if (item.state === "succeeded") return { status: item.response.status, body: item.response.data };
  if (item.error.code === "BATCH_VALIDATION_ABORTED") return null;
  if (item.error instanceof HttpError) return { status: item.error.status, body: item.error.responseBody };
  return undefined;
}
