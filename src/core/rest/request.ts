import type {
  CommunicationOptions,
  NormalizedRequest,
  HttpMethod,
  RestRequest,
} from "../contracts/request.js";
import { HttpTransport } from "../transport/http.js";
import { executeWithRetry } from "../transport/retry.js";
import type { RestResponse } from "../contracts/response.js";
import { parseResponse } from "./response.js";
import type { AuthenticationConfig } from "../transport/authentication.js";
import { applyAuthentication } from "../transport/authentication.js";
import { hasHeader, mergeHeaders } from "../transport/headers.js";
import { buildRequestUrl } from "./url.js";
import { serializeRequestBody } from "../transport/body.js";

/** 请求分发器的依赖配置。 */
export interface DispatcherOptions {
  /** 执行单次网络请求的 HTTP 传输器。 */
  transport?: HttpTransport;
  /** 提供重试延迟等默认值的运行时配置。 */
  communication: CommunicationOptions;
}

/** 统一负责 HTTP 发送、响应解析、异常归一化与重试调度。 */
export class RequestDispatcher {
  /** 执行单次网络请求的 HTTP 传输器。 */
  private readonly transport: HttpTransport;
  /** 提供重试延迟等默认值的运行时配置。 */
  private readonly communication: CommunicationOptions;

  /** 创建具有传输和通信策略依赖的请求分发器。 */
  constructor(options: DispatcherOptions) {
    this.transport = options.transport ?? new HttpTransport();
    this.communication = options.communication;
  }

  /** 执行一个规范化请求，并返回解析后的统一响应。 */
  async dispatch<TData = unknown>(
    request: NormalizedRequest,
  ): Promise<RestResponse<TData>> {
    return executeWithRetry(
      async () =>
        this.transport.send(request, (response, signal) =>
          parseResponse<TData>(
            response,
            request.maxResponseBytes,
            signal,
            request.responseType,
          ),
        ),
      {
        attempts: request.retryAttempts,
        delayMs: this.communication.retryDelayMs,
        signal: request.signal,
      },
    );
  }
}

/** 请求规范化器需要的客户端级配置。 */
export interface RequestBuilderOptions {
  /** WordPress 站点根地址。 */
  baseUrl: string;
  /** 可选认证配置。 */
  authentication?: AuthenticationConfig;
  /** 每个请求都会携带的默认请求头。 */
  defaultHeaders: Readonly<Record<string, string>>;
  /** 客户端默认通信策略。 */
  communication: CommunicationOptions;
  /** 默认响应体最大字节数。 */
  maxResponseBytes: number;
}

/** 仅允许读取方法使用客户端的默认重试次数。 */
function isReadMethod(method: HttpMethod): boolean {
  return method === "GET" || method === "HEAD";
}

/** 校验请求级数值选项是否为指定范围内的安全整数。 */
function assertInteger(name: string, value: number, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new TypeError(
      `${name} must be an integer greater than or equal to ${minimum}.`,
    );
  }
}

/** 将业务请求补全为可由 HTTP 传输层直接执行的规范化请求。 */
export function normalizeRequest<TBody>(
  request: RestRequest<TBody>,
  options: RequestBuilderOptions,
): NormalizedRequest {
  if (
    request.responseType !== undefined &&
    !["auto", "json", "text", "bytes"].includes(request.responseType)
  ) {
    throw new TypeError("Invalid response type.");
  }
  const method = request.method.toUpperCase() as HttpMethod;
  if (
    !["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"].includes(
      method,
    )
  ) {
    throw new TypeError("Unsupported HTTP method.");
  }
  if ((method === "GET" || method === "HEAD") && request.body !== undefined) {
    throw new TypeError(`${method} requests must not contain a body.`);
  }

  const timeoutMs = request.timeoutMs ?? options.communication.requestTimeoutMs;
  const retryAttempts =
    request.retryAttempts ??
    (isReadMethod(method) ? options.communication.retryAttempts : 0);
  const maxResponseBytes = request.maxResponseBytes ?? options.maxResponseBytes;
  assertInteger("Request timeout", timeoutMs, 1);
  assertInteger("Retry attempts", retryAttempts, 0);
  assertInteger("Response byte limit", maxResponseBytes, 1);

  const initialHeaders = mergeHeaders(options.defaultHeaders, request.headers);
  if (hasHeader(initialHeaders, "authorization")) {
    throw new TypeError(
      "Authorization header must be configured on the WordPress REST client.",
    );
  }
  const serialized = serializeRequestBody(
    request.body,
    initialHeaders,
    request.bodyFormat,
  );
  if (serialized.body instanceof ReadableStream && retryAttempts > 0) {
    throw new TypeError("Streaming request bodies cannot be retried.");
  }
  const headers = applyAuthentication(
    serialized.headers,
    request.authenticated === false ? undefined : options.authentication,
  );

  return {
    method,
    url: buildRequestUrl(options.baseUrl, request.path, request.query),
    headers,
    ...(serialized.body === undefined ? {} : { body: serialized.body }),
    timeoutMs,
    retryAttempts,
    maxResponseBytes,
    responseType: request.responseType ?? "auto",
    ...(request.signal ? { signal: request.signal } : {}),
  };
}
