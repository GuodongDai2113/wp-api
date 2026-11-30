import { loadProjectEnvironment } from "./project.js";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_RETRY_ATTEMPTS,
  DEFAULT_RETRY_DELAY_MS
} from "./constants.js";

/** 新通信架构使用的运行时环境配置。 */
export interface EnvironmentConfig {
  /** 单次 HTTP 请求的超时时间，单位为毫秒。 */
  requestTimeoutMs: number;
  /** 请求失败后的最大重试次数，不包含首次请求。 */
  retryAttempts: number;
  /** 指数退避的基础延迟，单位为毫秒。 */
  retryDelayMs: number;
  /** 是否输出调试日志。 */
  debug: boolean;
}

/** 可注入的环境变量集合，便于测试和不同运行环境复用。 */
export type EnvironmentSource = Readonly<Record<string, string | undefined>>;

/** 将环境变量解析为非负整数，并在缺失时使用默认值。 */
function readNonNegativeInteger(
  source: EnvironmentSource,
  name: string,
  fallback: number
): number {
  const rawValue = source[name];
  if (rawValue === undefined || rawValue.trim() === "") return fallback;

  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`Environment variable ${name} must be a non-negative integer.`);
  }
  return value;
}

/** 将环境变量解析为正整数，并在缺失时使用默认值。 */
function readPositiveInteger(
  source: EnvironmentSource,
  name: string,
  fallback: number
): number {
  const value = readNonNegativeInteger(source, name, fallback);
  if (value === 0) {
    throw new TypeError(`Environment variable ${name} must be greater than zero.`);
  }
  return value;
}

/** 将常见布尔文本解析为布尔值。 */
function readBoolean(source: EnvironmentSource, name: string, fallback: boolean): boolean {
  const rawValue = source[name];
  if (rawValue === undefined || rawValue.trim() === "") return fallback;

  const normalized = rawValue.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  throw new TypeError(`Environment variable ${name} must be a boolean value.`);
}

/** 从给定环境变量中读取并校验新架构的运行时配置。 */
export function loadEnvironmentConfig(source: EnvironmentSource = loadProjectEnvironment()): EnvironmentConfig {
  return Object.freeze({
    requestTimeoutMs: readPositiveInteger(
      source,
      "WP_API_REQUEST_TIMEOUT_MS",
      DEFAULT_REQUEST_TIMEOUT_MS
    ),
    retryAttempts: readNonNegativeInteger(
      source,
      "WP_API_RETRY_ATTEMPTS",
      DEFAULT_RETRY_ATTEMPTS
    ),
    retryDelayMs: readNonNegativeInteger(
      source,
      "WP_API_RETRY_DELAY_MS",
      DEFAULT_RETRY_DELAY_MS
    ),
    debug: readBoolean(source, "WP_API_DEBUG", false)
  });
}

/** 合并环境配置覆盖值，并对最终配置执行与环境变量相同的数值校验。 */
export function resolveEnvironmentConfig(
  overrides: Partial<EnvironmentConfig> = {},
  source: EnvironmentSource = loadProjectEnvironment()
): EnvironmentConfig {
  const resolved = { ...loadEnvironmentConfig(source), ...overrides };
  if (!Number.isSafeInteger(resolved.requestTimeoutMs) || resolved.requestTimeoutMs <= 0) {
    throw new TypeError("Request timeout must be a positive integer.");
  }
  if (!Number.isSafeInteger(resolved.retryAttempts) || resolved.retryAttempts < 0) {
    throw new TypeError("Retry attempts must be a non-negative integer.");
  }
  if (!Number.isSafeInteger(resolved.retryDelayMs) || resolved.retryDelayMs < 0) {
    throw new TypeError("Retry delay must be a non-negative integer.");
  }
  if (typeof resolved.debug !== "boolean") {
    throw new TypeError("Debug option must be a boolean value.");
  }
  return Object.freeze(resolved);
}

