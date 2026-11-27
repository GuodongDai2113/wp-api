/** 默认请求超时时间，单位为毫秒。 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** 默认响应体最大字节数。 */
export const DEFAULT_MAX_RESPONSE_BYTES = 25 * 1024 * 1024;

/** 默认重试次数，不包含首次请求。 */
export const DEFAULT_RETRY_ATTEMPTS = 2;

/** 默认重试基础延迟，单位为毫秒。 */
export const DEFAULT_RETRY_DELAY_MS = 300;

/** WordPress REST API 的默认根路径。 */
export const DEFAULT_API_ROOT = "/wp-json";

/** 用于标识客户端请求来源的默认 User-Agent。 */
export const DEFAULT_USER_AGENT = "wp-api-mcp/next";

