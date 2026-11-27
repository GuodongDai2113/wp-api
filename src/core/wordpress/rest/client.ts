import {
  DEFAULT_API_ROOT,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_USER_AGENT
} from "../../../config/constants.js";
import { resolveEnvironmentConfig, type EnvironmentConfig } from "../../../config/environment.js";
import type { AuthenticationConfig, FetchImplementation } from "../../transport/index.js";
import { HttpTransport } from "../../transport/http.js";
import type {
  BatchOptions,
  BatchRequestItem,
  BatchResult,
  RestRequest,
  RestResponse,
  WordPressBatchRequestBody,
  WordPressBatchResponseBody
} from "./contracts/index.js";
import { mergeHeaders } from "../../utils/headers.js";
import type { Logger } from "../../utils/logger.js";
import { createConsoleLogger, silentLogger } from "../../utils/logger.js";
import { createBatchRequest, parseBatchResponse } from "./batch.js";
import { RequestDispatcher } from "./dispatcher.js";
import { normalizeRequest, type RequestBuilderOptions } from "./request-builder.js";

/** 通信客户端的创建选项。 */
export interface WordPressRestClientOptions {
  /** WordPress 站点根地址。 */
  baseUrl: string;
  /** WordPress REST API 根路径，默认使用 /wp-json。 */
  apiRoot?: string;
  /** 客户端统一管理的认证配置。 */
  authentication?: AuthenticationConfig;
  /** 每个请求都会携带的默认请求头。 */
  defaultHeaders?: Readonly<Record<string, string>>;
  /** 覆盖从环境变量读取的运行时配置。 */
  environment?: Partial<EnvironmentConfig>;
  /** 单个响应体允许读取的最大字节数。 */
  maxResponseBytes?: number;
  /** 可替换的 Fetch 实现。 */
  fetchImplementation?: FetchImplementation;
  /** 可替换的结构化日志器。 */
  logger?: Logger;
}

/** 合并环境变量配置和调用方提供的局部覆盖值。 */
function createEnvironment(overrides?: Partial<EnvironmentConfig>): EnvironmentConfig {
  return resolveEnvironmentConfig(overrides);
}

/** 面向业务服务的统一 WordPress 通信客户端。 */
export class WordPressRestClient {
  /** 请求规范化器需要的客户端级配置。 */
  private readonly requestOptions: RequestBuilderOptions;
  /** 负责发送、解析和重试请求的分发器。 */
  private readonly dispatcher: RequestDispatcher;
  /** 创建配置完整的 WordPress 通信客户端。 */
  constructor(options: WordPressRestClientOptions) {
    const environment = createEnvironment(options.environment);
    const logger = options.logger ?? (environment.debug ? createConsoleLogger(true) : silentLogger);
    this.requestOptions = {
      baseUrl: options.baseUrl,
      apiRoot: options.apiRoot ?? DEFAULT_API_ROOT,
      authentication: options.authentication,
      defaultHeaders: mergeHeaders(
        { Accept: "application/json", "User-Agent": DEFAULT_USER_AGENT },
        options.defaultHeaders
      ),
      environment,
      maxResponseBytes: options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
    };
    this.dispatcher = new RequestDispatcher({
      environment,
      logger,
      transport: new HttpTransport(options.fetchImplementation)
    });
  }

  /** 执行单个通信请求。 */
  async request<TData = unknown, TBody = unknown>(
    request: RestRequest<TBody>
  ): Promise<RestResponse<TData>> {
    return this.dispatcher.dispatch<TData>(normalizeRequest(request, this.requestOptions));
  }

  /** 通过 WordPress batch/v1 接口在一次 HTTP 请求中执行一组子请求。 */
  async batch<TData = unknown>(
    items: readonly BatchRequestItem[],
    options: BatchOptions = {}
  ): Promise<BatchResult<TData>> {
    if (items.length === 0) return { items: [], succeeded: 0, failed: 0 };

    const request = createBatchRequest(items, options);
    const response = await this.request<WordPressBatchResponseBody, WordPressBatchRequestBody>(
      request
    );
    return parseBatchResponse<TData>(items, response);
  }
}

/** 面向业务功能的 WordPress REST 客户端。 */
