import { CoreError, type CoreErrorOptions } from "./base-error.js";

/** 网络连接、DNS 或底层 fetch 失败时抛出的异常。 */
export class NetworkError extends CoreError {
  /** 创建一个可按策略重试的网络异常。 */
  constructor(message: string, options: CoreErrorOptions = {}) {
    super(message, {
      ...options,
      code: options.code ?? "NETWORK_ERROR",
      retryable: options.retryable ?? true,
    });
  }
}
