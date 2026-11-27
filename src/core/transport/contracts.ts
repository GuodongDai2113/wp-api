/** 底层 HTTP 传输支持的方法。 */
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";

/** 查询参数允许使用的基本值。 */
export type QueryPrimitive = string | number | boolean | null | undefined;

/** 查询参数既可以是单值，也可以是同类值数组。 */
export type QueryValue = QueryPrimitive | readonly QueryPrimitive[];

/** 通用查询参数集合。 */
export type QueryParameters = Readonly<Record<string, QueryValue>>;

/** 经上层规范化后交给 HTTP 传输器执行的请求。 */
export interface NormalizedRequest {
  /** 请求使用的 HTTP 方法。 */
  method: HttpMethod;
  /** 包含查询参数的完整请求 URL。 */
  url: string;
  /** 已合并的请求头。 */
  headers: Readonly<Record<string, string>>;
  /** 已序列化的请求体。 */
  body?: BodyInit;
  /** 请求超时时间，单位为毫秒。 */
  timeoutMs: number;
  /** 请求允许的重试次数，不包含首次请求。 */
  retryAttempts: number;
  /** 响应体允许读取的最大字节数。 */
  maxResponseBytes: number;
  /** 外部取消信号。 */
  signal?: AbortSignal;
}
