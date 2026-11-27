import { CoreError, type CoreErrorOptions } from "./base-error.js";

/** 请求超过限定时间时抛出的异常。 */
export class TimeoutError extends CoreError {
  /** 实际采用的超时时间，单位为毫秒。 */
  readonly timeoutMs: number;

  /** 创建一个记录超时阈值的可重试异常。 */
  constructor(timeoutMs: number, options: CoreErrorOptions = {}) {
    super(`Request timed out after ${timeoutMs} ms.`, {
      ...options,
      code: options.code ?? "REQUEST_TIMEOUT",
      retryable: options.retryable ?? true,
    });
    this.timeoutMs = timeoutMs;
  }
}
