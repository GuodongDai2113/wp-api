/** 响应解析方式；自动模式根据媒体类型选择 JSON、文本或字节。 */
export type ResponseType = "auto" | "json" | "text" | "bytes";

/** 规范化响应中保留的分页信息。 */
export interface ResponsePagination {
  /** 当前筛选条件下的总记录数。 */
  total?: number;
  /** 当前筛选条件下的总页数。 */
  totalPages?: number;
}

/** 通信层返回给业务服务的统一响应。 */
export interface RestResponse<TData = unknown> {
  /** HTTP 状态码。 */
  status: number;
  /** HTTP 状态文本。 */
  statusText: string;
  /** 响应是否处于 200 到 299 范围内。 */
  ok: boolean;
  /** 响应的最终 URL。 */
  url: string;
  /** 规范化后的响应头。 */
  headers: Readonly<Record<string, string>>;
  /** 解析后的响应数据。 */
  data: TData;
  /** 从 WordPress 响应头提取的分页信息。 */
  pagination?: ResponsePagination;
}

/** WordPress REST API 常见错误响应结构。 */
export interface WordPressErrorPayload {
  /** WordPress 返回的机器可读错误代码。 */
  code: string;
  /** WordPress 返回的人类可读错误信息。 */
  message: string;
  /** WordPress 返回的附加错误数据。 */
  data?: unknown;
}
