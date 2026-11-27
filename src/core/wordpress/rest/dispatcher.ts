import type { EnvironmentConfig } from "../../../config/environment.js";
import { HttpTransport } from "../../transport/http.js";
import { executeWithRetry } from "../../transport/retry.js";
import type { RestResponse, NormalizedRequest } from "./contracts/index.js";
import type { Logger } from "../../utils/logger.js";
import { silentLogger } from "../../utils/logger.js";
import { parseResponse } from "./response-parser.js";

/** 请求分发器的依赖配置。 */
export interface DispatcherOptions {
  /** 执行单次网络请求的 HTTP 传输器。 */
  transport?: HttpTransport;
  /** 提供重试延迟等默认值的运行时配置。 */
  environment: EnvironmentConfig;
  /** 接收请求生命周期事件的日志器。 */
  logger?: Logger;
}

/** 统一负责 HTTP 发送、响应解析、异常归一化与重试调度。 */
export class RequestDispatcher {
  /** 执行单次网络请求的 HTTP 传输器。 */
  private readonly transport: HttpTransport;
  /** 提供重试延迟等默认值的运行时配置。 */
  private readonly environment: EnvironmentConfig;
  /** 接收请求生命周期事件的日志器。 */
  private readonly logger: Logger;

  /** 创建具有传输、配置与日志依赖的请求分发器。 */
  constructor(options: DispatcherOptions) {
    this.transport = options.transport ?? new HttpTransport();
    this.environment = options.environment;
    this.logger = options.logger ?? silentLogger;
  }

  /** 执行一个规范化请求，并返回解析后的统一响应。 */
  async dispatch<TData = unknown>(request: NormalizedRequest): Promise<RestResponse<TData>> {
    this.logger.debug("Dispatching WordPress request.", { method: request.method, url: request.url });
    return executeWithRetry(
      async () => parseResponse<TData>(await this.transport.send(request), request.maxResponseBytes),
      {
        attempts: request.retryAttempts,
        delayMs: this.environment.retryDelayMs,
        signal: request.signal,
        onRetry: (error, retryNumber, delayMs) => {
          this.logger.warn("Retrying WordPress request.", {
            method: request.method,
            url: request.url,
            retryNumber,
            delayMs,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }
    );
  }
}

/** WordPress REST 请求分发。 */
