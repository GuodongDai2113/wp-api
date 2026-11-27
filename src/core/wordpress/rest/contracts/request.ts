import type { HttpMethod, QueryParameters } from "../../../transport/contracts.js";

export type {
  HttpMethod,
  NormalizedRequest,
  QueryParameters,
  QueryPrimitive,
  QueryValue
} from "../../../transport/contracts.js";

/** 调用方传入的请求定义。 */
export interface RestRequest<TBody = unknown> {
  /** 请求使用的 HTTP 方法。 */
  method: HttpMethod;
  /** 相对于 WordPress REST 根目录的 API 路径。 */
  path: string;
  /** 可选查询参数。 */
  query?: QueryParameters;
  /** 可选请求头；认证头由传输层统一管理。 */
  headers?: Readonly<Record<string, string>>;
  /** 可选请求体。 */
  body?: TBody;
  /** 是否携带认证信息，默认为 true。 */
  authenticated?: boolean;
  /** 当前请求的超时时间，单位为毫秒。 */
  timeoutMs?: number;
  /** 当前请求允许的重试次数，不包含首次请求。 */
  retryAttempts?: number;
  /** 当前响应体允许读取的最大字节数。 */
  maxResponseBytes?: number;
  /** 外部取消信号。 */
  signal?: AbortSignal;
}

/** WordPress REST 请求契约。 */
