import type { RestRequest, HttpMethod } from "./request.js";
/** WordPress REST 批量请求契约。 */
import type { RestResponse } from "./response.js";

/** 单个批量请求项。 */
export interface BatchRequestItem<TBody = unknown> {
  /** 调用方用于关联结果的唯一标识。 */
  id: string;
  /** 需要执行的通信请求。 */
  request: RestRequest<TBody>;
}

/** 成功批量请求项的执行结果。 */
export interface BatchSucceededResultItem<TData = unknown> {
  /** 与输入项一致的唯一标识。 */
  id: string;
  /** 当前项已确认成功。 */
  state: "succeeded";
  /** 成功项固定为 true。 */
  success: true;
  /** 成功请求的完整通信响应。 */
  response: RestResponse<TData>;
}

/** 失败批量请求项的执行结果。 */
export interface BatchFailedResultItem {
  /** 与输入项一致的唯一标识。 */
  id: string;
  /** 当前项已确认失败。 */
  state: "failed";
  /** 失败项固定为 false。 */
  success: false;
  /** 失败请求转换后的异常。 */
  error: unknown;
}

/** 单个批量请求项的可辨识执行结果。 */
export type BatchResultItem<TData = unknown> = BatchSucceededResultItem<TData> | BatchFailedResultItem;

/** WordPress 批量接口支持的验证模式。 */
export type BatchValidationMode = "normal" | "require-all-validate";

/** WordPress 批量接口调用选项。 */
export interface BatchOptions {
  /** 子请求的统一验证模式。 */
  validation?: BatchValidationMode;
  /** 整个批量请求的超时时间，单位为毫秒。 */
  timeoutMs?: number;
  /** 整个批量请求允许的重试次数，不包含首次请求。 */
  retryAttempts?: number;
  /** 用于取消整个批量请求的外部信号。 */
  signal?: AbortSignal;
}

/** 发送给 WordPress batch/v1 接口的单个子请求。 */
export interface WordPressBatchSubrequest {
  /** 子请求使用的 HTTP 方法。 */
  method: HttpMethod;
  /** 相对于 wp-json 根目录的路径，包含已序列化的查询参数。 */
  path: string;
  /** 子请求携带的可选请求头。 */
  headers?: Readonly<Record<string, string>>;
  /** 子请求携带的 JSON 对象。 */
  body?: Readonly<Record<string, unknown>>;
}

/** 发送给 WordPress batch/v1 接口的请求体。 */
export interface WordPressBatchRequestBody {
  /** 本次批量请求包含的所有子请求。 */
  requests: readonly WordPressBatchSubrequest[];
  /** 子请求的统一验证模式。 */
  validation?: BatchValidationMode;
}

/** WordPress batch/v1 返回的单个子响应。 */
export interface WordPressBatchSubresponse {
  /** 子响应的 HTTP 状态码。 */
  status: number;
  /** 子响应返回的请求头。 */
  headers?: Readonly<Record<string, string | readonly string[]>>;
  /** 子响应返回的已解析数据。 */
  body?: unknown;
}

/** WordPress batch/v1 返回的完整响应体。 */
export interface WordPressBatchResponseBody {
  /** 与请求顺序一致的所有子响应。 */
  responses: readonly WordPressBatchSubresponse[];
}

/** 完整批量请求的聚合结果。 */
export interface BatchResult<TData = unknown> {
  /** 按输入顺序排列的逐项结果。 */
  items: readonly BatchResultItem<TData>[];
  /** 成功项数量。 */
  succeeded: number;
  /** 失败项数量。 */
  failed: number;
}

/** WordPress REST 批量请求契约。 */
