import type { EnvironmentConfig } from "../../../config/environment.js";
import type { AuthenticationConfig } from "../../transport/authentication.js";
import { applyAuthentication } from "../../transport/authentication.js";
import type { HttpMethod, NormalizedRequest } from "../../transport/contracts.js";
import type { RestRequest } from "./contracts/request.js";
import { hasHeader, mergeHeaders } from "../../utils/headers.js";
import { buildRequestUrl } from "./url.js";
import { serializeRequestBody } from "./body-serializer.js";

/** 请求规范化器需要的客户端级配置。 */
export interface RequestBuilderOptions {
  /** WordPress 站点根地址。 */
  baseUrl: string;
  /** WordPress REST API 根路径。 */
  apiRoot: string;
  /** 可选认证配置。 */
  authentication?: AuthenticationConfig;
  /** 每个请求都会携带的默认请求头。 */
  defaultHeaders: Readonly<Record<string, string>>;
  /** 运行时环境配置。 */
  environment: EnvironmentConfig;
  /** 默认响应体最大字节数。 */
  maxResponseBytes: number;
}

/** 判断 HTTP 方法是否具备默认重试所需的幂等语义。 */
function isIdempotentMethod(method: HttpMethod): boolean {
  return method === "GET" || method === "HEAD" || method === "PUT" || method === "DELETE";
}

/** 校验请求级数值选项是否为指定范围内的安全整数。 */
function assertInteger(name: string, value: number, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new TypeError(`${name} must be an integer greater than or equal to ${minimum}.`);
  }
}

/** 将业务请求补全为可由 HTTP 传输层直接执行的规范化请求。 */
export function normalizeRequest<TBody>(
  request: RestRequest<TBody>,
  options: RequestBuilderOptions
): NormalizedRequest {
  const method = request.method.toUpperCase() as HttpMethod;
  if ((method === "GET" || method === "HEAD") && request.body !== undefined) {
    throw new TypeError(`${method} requests must not contain a body.`);
  }

  const timeoutMs = request.timeoutMs ?? options.environment.requestTimeoutMs;
  const retryAttempts = request.retryAttempts
    ?? (isIdempotentMethod(method) ? options.environment.retryAttempts : 0);
  const maxResponseBytes = request.maxResponseBytes ?? options.maxResponseBytes;
  assertInteger("Request timeout", timeoutMs, 1);
  assertInteger("Retry attempts", retryAttempts, 0);
  assertInteger("Response byte limit", maxResponseBytes, 1);

  const initialHeaders = mergeHeaders(options.defaultHeaders, request.headers);
  if (hasHeader(initialHeaders, "authorization")) {
    throw new TypeError("Authorization header must be configured on the WordPress REST client.");
  }
  const serialized = serializeRequestBody(request.body, initialHeaders);
  const headers = applyAuthentication(
    serialized.headers,
    request.authenticated === false ? undefined : options.authentication
  );

  return {
    method,
    url: buildRequestUrl(options.baseUrl, request.path, request.query, options.apiRoot),
    headers,
    ...(serialized.body === undefined ? {} : { body: serialized.body }),
    timeoutMs,
    retryAttempts,
    maxResponseBytes,
    ...(request.signal ? { signal: request.signal } : {})
  };
}

/** WordPress REST 请求构建与规范化。 */
