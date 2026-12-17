import {
  executeWordPressBatch,
  normalizeWordPressBatchError,
  type WordPressBatchRequest,
  type BatchLimits,
  type WordPressBatchError,
} from "@jellydai/wp-ts-sdk/includes";
import type { BatchRequester } from "@jellydai/wp-ts-sdk/client";
/** 菜单与资源写入共用的请求体预算，全部分块通过预检后才允许发送。 */
export const batchLimits = Object.freeze({
  /** 单个 HTTP 请求体最多八兆字节。 */
  requestBytes: 8 * 1024 * 1024,
  /** 单次业务操作累计最多二十五兆字节。 */
  totalBytes: 25 * 1024 * 1024,
} satisfies BatchLimits);

/** 批量创建、更新和删除共用的关联信息，来源编号仅用于创建回执。 */
export interface BatchEntry {
  /** 输入顺序。 */
  index: number;
  /** 更新或删除的目标编号。 */
  id?: number;
  /** 创建条目的来源编号。 */
  sourceId?: number;
  /** 交由 SDK 校验和执行的子请求。 */
  request: WordPressBatchRequest;
}

/** 批量操作单项结果。 */
export interface BatchItemResult {
  /** 从零开始的输入顺序索引。 */
  index: number;
  /** 批量创建时可选的原始来源 ID。 */
  sourceId?: number;
  /** 创建后或更新目标的 WordPress ID。 */
  id?: number;
  /** 当前记录是否成功。 */
  success: boolean | null;
  /** 仅用于未知或尚未执行的条目；success=null，不能视为已失败。 */
  state?: "unknown" | "not_executed";
  /** 失败后的规范化错误。 */
  error?: WordPressBatchError;
}

/** 批量操作汇总结果。 */
export interface BatchResult {
  /** 输入记录总数。 */
  total: number;
  /** 成功记录数。 */
  succeeded: number;
  /** 失败记录数。 */
  failed: number;
  /** 已发出但无法确认结果的条目数；必须先核对站点，不得直接重跑创建。 */
  unknown: number;
  /** 中断后尚未发送的条目数。 */
  notExecuted: number;
  /** 结果未知时的核查提示，避免盲目重跑已确认创建的条目。 */
  recovery?: string;
  /** 与输入顺序一致的逐项结果。 */
  items: BatchItemResult[];
}

/** 由 SDK 执行分块与回执校验，统一转换为工具对外的编号、状态和统计。 */
export async function executeBatch(
  client: BatchRequester,
  entries: readonly BatchEntry[],
  label: string,
  confirmsSuccess: (body: Record<string, unknown>, entry: BatchEntry) => boolean,
  message: string,
): Promise<BatchResult> {
  const outcomes = await executeWordPressBatch(client, entries, label, confirmsSuccess, batchLimits);
  const items: BatchItemResult[] = outcomes.map(({ entry, state, response }) => {
    const base = {
      index: entry.index,
      ...(entry.id === undefined ? {} : { id: entry.id }),
      ...(entry.sourceId === undefined ? {} : { sourceId: entry.sourceId }),
    };
    if (state === "succeeded") {
      const id = entry.id ?? Number((response!.body as Record<string, unknown>).id);
      return { ...base, id, success: true };
    }
    if (state === "failed") return { ...base, success: false, error: normalizeWordPressBatchError(response!, message) };
    return { ...base, success: null, state: state === "notExecuted" ? "not_executed" : state };
  });
  return {
    total: items.length,
    succeeded: items.filter((item) => item.success === true).length,
    failed: items.filter((item) => item.success === false).length,
    unknown: items.filter((item) => item.state === "unknown").length,
    notExecuted: items.filter((item) => item.state === "not_executed").length,
    ...(items.some((item) => item.state === "unknown")
      ? {
          recovery:
            "Unknown entries may have been applied; repeating them can duplicate effects. not_executed entries were not sent.",
        }
      : {}),
    items,
  };
}
