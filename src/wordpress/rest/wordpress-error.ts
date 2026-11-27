import { HttpError, type HttpErrorOptions } from "../../core/errors/http-error.js";

/** WordPress REST API 错误的附加选项。 */
export interface WordPressErrorOptions extends HttpErrorOptions {
  /** WordPress 返回的机器可读错误代码。 */
  wordpressCode: string;
  /** WordPress 返回的附加错误数据。 */
  wordpressData?: unknown;
}

/** WordPress REST API 返回标准错误对象时抛出的异常。 */
export class WordPressError extends HttpError {
  /** WordPress 返回的机器可读错误代码。 */
  readonly wordpressCode: string;
  /** WordPress 返回的附加错误数据。 */
  readonly wordpressData?: unknown;

  /** 创建一个保留 WordPress 错误语义的 HTTP 异常。 */
  constructor(message: string, options: WordPressErrorOptions) {
    super(message, { ...options, code: options.code ?? "WORDPRESS_ERROR" });
    this.wordpressCode = options.wordpressCode;
    this.wordpressData = options.wordpressData;
  }
}

/** WordPress REST 错误。 */
