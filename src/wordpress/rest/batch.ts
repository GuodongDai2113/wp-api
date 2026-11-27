import { CoreError } from "../../core/errors/base-error.js";
import { HttpError } from "../../core/errors/http-error.js";
import { WordPressError } from "./wordpress-error.js";
import type {
  BatchOptions,
  BatchRequestItem,
  BatchResult,
  BatchResultItem,
  RestRequest,
  RestResponse,
  WordPressBatchRequestBody,
  WordPressBatchResponseBody,
  WordPressBatchSubrequest,
  WordPressBatchSubresponse,
  WordPressErrorPayload
} from "./contracts/index.js";
import { hasHeader } from "../../core/utils/headers.js";
import { serializeQuery } from "../../core/utils/query.js";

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
  if (/^https?:\/\//i.test(path) || path.includes("?") || path.includes("#")) {
    throw new TypeError(`Batch item ${item.id} must use a relative path and separate query parameters.`);
  }

  const query = serializeQuery(item.request.query);
  return `/${path.replace(/^\/+/, "")}${query ? `?${query}` : ""}`;
}

/** 将单个通信请求转换为 WordPress batch/v1 子请求。 */
function buildSubrequest(item: BatchRequestItem): WordPressBatchSubrequest {
  const { request } = item;
  if (request.signal || request.timeoutMs !== undefined || request.retryAttempts !== undefined) {
    throw new TypeError(
      `Batch item ${item.id} cannot define signal, timeoutMs, or retryAttempts; configure them on BatchOptions.`
    );
  }
  if (request.headers && hasHeader(request.headers, "authorization")) {
    throw new TypeError(`Batch item ${item.id} cannot define an Authorization header.`);
  }
  if ((request.method === "GET" || request.method === "HEAD") && request.body !== undefined) {
    throw new TypeError(`Batch item ${item.id} ${request.method} request must not contain a body.`);
  }

  const body = normalizeBatchBody(request.body);
  return {
    method: request.method,
    path: buildSubrequestPath(item),
    ...(request.headers ? { headers: request.headers } : {}),
    ...(body ? { body } : {})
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
  options: BatchOptions = {}
): RestRequest<WordPressBatchRequestBody> {
  if (items.length === 0) throw new TypeError("WordPress batch request must contain at least one item.");
  assertUniqueItemIds(items);

  const body: WordPressBatchRequestBody = {
    requests: items.map(buildSubrequest),
    ...(options.validation && options.validation !== "normal"
      ? { validation: options.validation }
      : {})
  };
  const authenticated = items.some((item) => item.request.authenticated !== false);

  return {
    method: "POST",
    path: WORDPRESS_BATCH_ENDPOINT,
    body,
    authenticated,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.retryAttempts === undefined ? {} : { retryAttempts: options.retryAttempts }),
    ...(options.signal ? { signal: options.signal } : {})
  };
}

/** 将 WordPress 子响应头转换为通信响应使用的字符串请求头。 */
function normalizeSubresponseHeaders(
  headers: WordPressBatchSubresponse["headers"]
): Readonly<Record<string, string>> {
  const normalized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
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
      details: { url }
    });
  }
  return new HttpError(`Batch subrequest failed with status ${subresponse.status}.`, {
    status: subresponse.status,
    responseBody: subresponse.body,
    details: { url }
  });
}

/** 将成功子响应转换为通信层统一响应。 */
function createSuccessfulSubresponse<TData>(
  item: BatchRequestItem,
  subresponse: WordPressBatchSubresponse,
  batchUrl: string
): RestResponse<TData> {
  return {
    status: subresponse.status,
    statusText: "",
    ok: true,
    url: resolveSubresponseUrl(batchUrl, item),
    headers: normalizeSubresponseHeaders(subresponse.headers),
    data: subresponse.body as TData
  };
}

/** 将 batch/v1 响应按输入顺序解析为逐项成功或失败结果。 */
export function parseBatchResponse<TData = unknown>(
  items: readonly BatchRequestItem[],
  response: RestResponse<WordPressBatchResponseBody>
): BatchResult<TData> {
  const subresponses = response.data?.responses;
  if (!Array.isArray(subresponses) || subresponses.length !== items.length) {
    throw new CoreError("WordPress batch response does not match the submitted request count.", {
      code: "INVALID_BATCH_RESPONSE",
      details: { expected: items.length, received: Array.isArray(subresponses) ? subresponses.length : null }
    });
  }

  const results: BatchResultItem<TData>[] = subresponses.map((subresponse, index) => {
    const item = items[index];
    const url = resolveSubresponseUrl(response.url, item);
    if (!Number.isSafeInteger(subresponse.status) || subresponse.status < 100 || subresponse.status > 599) {
      throw new CoreError("WordPress batch response contains an invalid subresponse status.", {
        code: "INVALID_BATCH_RESPONSE",
        details: { index, status: subresponse.status }
      });
    }
    if (subresponse.status >= 200 && subresponse.status < 300) {
      return {
        id: item.id,
        state: "succeeded",
        success: true,
        response: createSuccessfulSubresponse<TData>(item, subresponse, response.url)
      };
    }
    return {
      id: item.id,
      state: "failed",
      success: false,
      error: createSubresponseError(subresponse, url)
    };
  });

  return {
    items: results,
    succeeded: results.filter((item) => item.state === "succeeded").length,
    failed: results.filter((item) => item.state === "failed").length
  };
}

/** WordPress 原生批量请求支持。 */
