import type { EnvironmentConfig } from "../../config/environment.js";
import type { RequestBuilderOptions } from "../../core/wordpress/rest/request-builder.js";

/** 测试使用的固定运行时配置，避免依赖本机环境变量。 */
export const TEST_ENVIRONMENT: EnvironmentConfig = Object.freeze({
  requestTimeoutMs: 1_000,
  retryAttempts: 2,
  retryDelayMs: 0,
  debug: false
});

/** 创建请求规范化测试所需的完整客户端选项。 */
export function createRequestBuilderOptions(
  overrides: Partial<RequestBuilderOptions> = {}
): RequestBuilderOptions {
  return {
    baseUrl: "https://example.com",
    apiRoot: "/wp-json",
    defaultHeaders: { Accept: "application/json" },
    environment: TEST_ENVIRONMENT,
    maxResponseBytes: 1024 * 1024,
    ...overrides
  };
}


/** WordPress REST 通信测试辅助函数。 */
