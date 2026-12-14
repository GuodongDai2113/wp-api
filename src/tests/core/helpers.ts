import { WordPressClient, CoreError, type FetchImplementation, type WordPressClientOptions } from "../../core/index.js";

/** 创建没有默认重试和等待的测试客户端；每个测试独立注入传输行为。 */
export function createClient(
  fetchImplementation: FetchImplementation,
  options: Partial<WordPressClientOptions> = {},
): WordPressClient {
  return new WordPressClient({
    baseUrl: "https://example.test/site",
    communication: { retryAttempts: 0, retryDelayMs: 0 },
    ...options,
    fetchImplementation,
  });
}

/** 创建按稳定错误码匹配核心异常的断言函数。 */
export function hasCode(code: string): (error: unknown) => boolean {
  return (error: unknown): boolean => error instanceof CoreError && error.code === code;
}
