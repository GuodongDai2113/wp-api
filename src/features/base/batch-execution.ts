import type { WordPressClient } from "../../core/index.js";
import { executeWordPressBatch, type WordPressBatchRequest, type BatchLimits } from "../../includes/rest/batch.js";

/** 菜单与资源写入共用的请求体预算，全部分块通过预检后才允许发送。 */
export const batchLimits = Object.freeze({
  /** 单个 HTTP 请求体最多八兆字节。 */
  requestBytes: 8 * 1024 * 1024,
  /** 单次业务操作累计最多二十五兆字节。 */
  totalBytes: 25 * 1024 * 1024,
} satisfies BatchLimits);

/** 使用业务层统一的字节上限执行 WordPress 批量写入。 */
export function executeBatch<T extends { /** 当前条目的 REST 子请求。 */ request: WordPressBatchRequest }>(
  client: WordPressClient,
  entries: readonly T[],
  label: string,
  confirmsSuccess: (body: Record<string, unknown>, entry: T) => boolean,
) {
  return executeWordPressBatch(client, entries, label, confirmsSuccess, batchLimits);
}
