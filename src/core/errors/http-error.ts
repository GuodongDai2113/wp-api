import { CoreError, type CoreErrorOptions } from "./base-error.js";

/** 非成功 HTTP 响应的附加选项。 */
export interface HttpErrorOptions extends CoreErrorOptions {
  /** 服务器返回的 HTTP 状态码。 */
  status: number;
  /** 服务器返回的 HTTP 状态文本。 */
  statusText?: string;
  /** 已解析的响应体。 */
  responseBody?: unknown;
}

/** 收到非 2xx HTTP 响应时抛出的异常。 */
export class HttpError extends CoreError {
  /** 服务器返回的 HTTP 状态码。 */
  readonly status: number;
  /** 服务器返回的 HTTP 状态文本。 */
  readonly statusText?: string;
  /** 已解析的响应体。 */
  readonly responseBody?: unknown;

  /** 创建一个保留状态码与响应体的 HTTP 异常。 */
  constructor(message: string, options: HttpErrorOptions) {
    const retryable =
      options.retryable ??
      (options.status === 408 ||
        options.status === 429 ||
        options.status >= 500);
    super(message, {
      ...options,
      code: options.code ?? "HTTP_ERROR",
      retryable,
    });
    this.status = options.status;
    this.statusText = options.statusText;
    this.responseBody = options.responseBody;
  }
}
