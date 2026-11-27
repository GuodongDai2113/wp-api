/** 所有新通信架构异常的公共选项。 */
export interface CoreErrorOptions extends ErrorOptions {
  /** 便于程序判断异常类型的稳定错误码。 */
  code?: string;
  /** 不包含凭据的诊断上下文。 */
  details?: Readonly<Record<string, unknown>>;
  /** 该异常对应的操作是否可以安全重试。 */
  retryable?: boolean;
}

/** 新通信架构中所有可识别异常的基类。 */
export class CoreError extends Error {
  /** 便于程序判断异常类型的稳定错误码。 */
  readonly code: string;
  /** 不包含凭据的诊断上下文。 */
  readonly details?: Readonly<Record<string, unknown>>;
  /** 该异常对应的操作是否可以安全重试。 */
  readonly retryable: boolean;

  /** 创建一个带错误码、上下文和重试标记的核心异常。 */
  constructor(message: string, options: CoreErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code ?? "CORE_ERROR";
    this.details = options.details;
    this.retryable = options.retryable ?? false;
  }
}

