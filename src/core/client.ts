import type { WordPressClientInput, WordPressClientContext } from "./accounts/registry.js";
import { DEFAULT_REQUEST_TIMEOUT_MS, DEFAULT_RETRY_ATTEMPTS, DEFAULT_RETRY_DELAY_MS, DEFAULT_MAX_RESPONSE_BYTES } from "./config/index.js";
import type { CommunicationOptions, RestRequest } from "./contracts/request.js";
import { normalizeBaseUrl } from "./rest/url.js";
import {
  createAuthenticationHeaders,
  type AuthenticationConfig,
} from "./transport/authentication.js";
import type { FetchImplementation } from "./transport/http.js";
import { HttpTransport } from "./transport/http.js";
import type {
  BatchOptions,
  BatchRequestItem,
  BatchResult,
  WordPressBatchRequestBody,
  WordPressBatchResponseBody,
} from "./contracts/batch.js";
import type { RestResponse } from "./contracts/response.js";
import { mergeHeaders } from "./transport/headers.js";
import { createBatchRequest, parseBatchResponse } from "./rest/batch.js";
import {
  RequestDispatcher,
  normalizeRequest,
  type RequestBuilderOptions,
} from "./rest/request.js";

/** 通信客户端的创建选项。 */
export interface WordPressClientOptions {
  /** 已保存客户名称；匿名或临时客户可以省略。 */
  name?: string;
  /** WordPress 站点根地址。 */
  baseUrl: string;
  /** 客户端统一管理的认证配置。 */
  authentication?: AuthenticationConfig;
  /** 每个请求都会携带的默认请求头。 */
  defaultHeaders?: Readonly<Record<string, string>>;
  /** 可覆盖的默认通信策略，不读取环境变量。 */
  communication?: Partial<CommunicationOptions>;
  /** 单个响应体允许读取的最大字节数。 */
  maxResponseBytes?: number;
  /** 可替换的 Fetch 实现。 */
  fetchImplementation?: FetchImplementation;
}

/** 面向业务服务的统一 WordPress 通信客户端。 */
export class WordPressClient {
  /** 客户名称；匿名或临时客户为 undefined。 */
  readonly name: string | undefined;
  /** 当前客户实际请求的规范化站点根地址。 */
  readonly siteUrl: string;

  /** 从本地 JSON 账号文件加载客户实体，直接提供请求和批量请求能力。 */
  static async fromSaved(input: WordPressClientInput, context: WordPressClientContext = {}): Promise<WordPressClient> {
    const { resolveWordPressClient } = await import("./accounts/registry.js");
    return resolveWordPressClient(input, context);
  }

  /** 对外序列化仅返回客户身份摘要，不包含认证信息。 */
  toJSON(): { name: string | undefined; siteUrl: string } {
    return { name: this.name, siteUrl: this.siteUrl };
  }

  /** 请求规范化器需要的客户端级配置。 */
  readonly #requestOptions: RequestBuilderOptions;
  /** 负责发送、解析和重试请求的分发器。 */
  readonly #dispatcher: RequestDispatcher;
  /** 创建配置完整的 WordPress 通信客户端。 */
  constructor(options: WordPressClientOptions) {
    if (options.name !== undefined && (typeof options.name !== "string" || !options.name.trim())) {
      throw new TypeError("Client name must be a non-blank string.");
    }
    this.name = options.name?.trim();
    this.siteUrl = normalizeBaseUrl(options.baseUrl);
    createAuthenticationHeaders(options.authentication);
    const communication = resolveCommunicationOptions(options.communication);
    const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
      throw new TypeError(
        "Response byte limit must be a positive safe integer.",
      );
    }
    this.#requestOptions = {
      baseUrl: this.siteUrl,
      authentication: options.authentication
        ? Object.freeze({ ...options.authentication })
        : undefined,
      defaultHeaders: mergeHeaders(
        { Accept: "application/json" },
        options.defaultHeaders,
      ),
      communication,
      maxResponseBytes,
    };
    this.#dispatcher = new RequestDispatcher({
      communication,
      transport: new HttpTransport(options.fetchImplementation),
    });
  }

  /** 执行单个通信请求。 */
  async request<TData = unknown, TBody = unknown>(
    request: RestRequest<TBody>,
  ): Promise<RestResponse<TData>> {
    return this.#dispatcher.dispatch<TData>(
      normalizeRequest(request, this.#requestOptions),
    );
  }

  /** 通过 WordPress batch/v1 接口在一次 HTTP 请求中执行一组子请求。 */
  async batch<TData = unknown>(
    items: readonly BatchRequestItem[],
    options: BatchOptions = {},
  ): Promise<BatchResult<TData>> {
    if (items.length === 0) return { items: [], succeeded: 0, failed: 0 };

    const snapshot = items.map((item) => ({
      ...item,
      request: {
        ...item.request,
        query: item.request.query
          ? structuredClone(item.request.query)
          : undefined,
      },
    }));
    const request = createBatchRequest(snapshot, options);
    const response = await this.request<
      WordPressBatchResponseBody,
      WordPressBatchRequestBody
    >(request);
    return parseBatchResponse<TData>(snapshot, response);
  }
}

/** 复制并校验客户端通信策略，避免共享调用方的可变配置。 */
function resolveCommunicationOptions(
  options: Partial<CommunicationOptions> = {},
): Readonly<CommunicationOptions> {
  const resolved = {
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    retryAttempts: DEFAULT_RETRY_ATTEMPTS,
    retryDelayMs: DEFAULT_RETRY_DELAY_MS,
    ...Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)),
  };
  for (const [name, value] of Object.entries(resolved)) {
    if (
      !Number.isSafeInteger(value) ||
      value < (name === "requestTimeoutMs" ? 1 : 0)
    ) {
      throw new TypeError(`Invalid communication option: ${name}`);
    }
  }
  return Object.freeze(resolved);
}
