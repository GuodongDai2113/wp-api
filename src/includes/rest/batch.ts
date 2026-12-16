import {
  HttpError,
  createBatchRequest,
  type WordPressClient,
  type QueryParameters,
  type BatchResult,
} from "../../core/index.js";
import type { WordPressBatchSubresponse } from "../../core/contracts/batch.js";
import { isJsonObject } from "../objects.js";

/** WordPress batch/v1 默认支持的单批最大子请求数。 */
const WORDPRESS_BATCH_SIZE = 25;

/** 调用方根据站点和业务约束提供的批量请求字节上限。 */
export interface BatchLimits {
  /** 每个请求体允许的最大字节数。 */
  requestBytes: number;
  /** 所有请求体累计允许的最大字节数。 */
  totalBytes: number;
}

/** 用 UTF-8 编码计算实际发送的 JSON 字节数。 */
const encoder = new TextEncoder();
/** 空 WordPress batch/v1 请求包装的序列化字节数。 */
const EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES = encoder.encode(JSON.stringify({ requests: [] })).byteLength;

/** 发送给 WordPress batch/v1 的单个写入子请求。 */
export interface WordPressBatchRequest {
  /** 子请求使用的 HTTP 方法。 */
  method: "POST" | "DELETE";
  /** wp-json 根路径下的子请求路径。 */
  path: string;
  /** 独立查询参数，由 core 按统一规则编码。 */
  query?: QueryParameters;
  /** 已完成字段映射和校验的 REST 请求体。 */
  body: Record<string, unknown>;
}

/** WordPress batch 子请求的规范化错误。 */
export interface WordPressBatchError {
  /** WordPress 错误码。 */
  code: string;
  /** 可供调用方展示的错误消息。 */
  message: string;
  /** 子请求 HTTP 状态码。 */
  status: number;
}

/** 同时按条目数和序列化字节数校验并切分 WordPress batch 子请求。 */
export function chunkWordPressBatchEntries<TEntry extends { request: WordPressBatchRequest }>(
  entries: readonly TEntry[],
  label: string,
  limits: BatchLimits,
): TEntry[][] {
  if (![limits.requestBytes, limits.totalBytes].every((size) => Number.isSafeInteger(size) && size > 0))
    throw new TypeError("Invalid batch limits.");
  const chunks: TEntry[][] = [];
  let chunk: TEntry[] = [];
  let chunkBytes = EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES;
  let totalPayloadBytes = 0;

  for (const [index, entry] of entries.entries()) {
    const requestBytes = encoder.encode(
      JSON.stringify(
        createBatchRequest([{ id: String(index), request: entry.request }], { validation: "normal" }).body!.requests[0],
      ),
    ).byteLength;
    if (EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES + requestBytes > limits.requestBytes) {
      throw new Error(
        `${label} item ${index + 1} exceeds the maximum batch request size of ${limits.requestBytes} bytes.`,
      );
    }

    const additionBytes = requestBytes + (chunk.length === 0 ? 0 : 1);
    if (chunk.length >= WORDPRESS_BATCH_SIZE || chunkBytes + additionBytes > limits.requestBytes) {
      chunks.push(chunk);
      totalPayloadBytes += chunkBytes;
      chunk = [];
      chunkBytes = EMPTY_WORDPRESS_BATCH_PAYLOAD_BYTES;
    }
    chunkBytes += requestBytes + (chunk.length === 0 ? 0 : 1);
    chunk.push(entry);
  }

  if (chunk.length > 0) {
    chunks.push(chunk);
    totalPayloadBytes += chunkBytes;
  }
  if (totalPayloadBytes > limits.totalBytes) {
    throw new Error(`${label} exceeds the maximum total batch size of ${limits.totalBytes} bytes.`);
  }
  return chunks;
}

/** 从 WordPress batch 子响应中提取稳定的错误码、消息和状态。 */
export function normalizeWordPressBatchError(
  response: WordPressBatchSubresponse,
  fallbackMessage: string,
): WordPressBatchError {
  const body = isJsonObject(response.body) ? response.body : {};
  const code = typeof body.code === "string" ? body.code : "wordpress_batch_item_failed";
  const message = typeof body.message === "string" ? body.message : fallbackMessage;
  return {
    code,
    message,
    status: response.status,
  };
}

/** 判断 WordPress batch 子响应是否成功且包含对象形式的实体。 */
function isSuccessfulWordPressBatchResponse(
  response: WordPressBatchSubresponse,
): response is WordPressBatchSubresponse & { /** 已校验的实体对象。 */ body: Record<string, unknown> } {
  return response.status >= 200 && response.status < 300 && isJsonObject(response.body);
}

/** 批处理条目已知的执行状态，未知与未执行不能计为失败或自动重试。 */
export type BatchExecutionState = "succeeded" | "failed" | "unknown" | "not_executed";

/** 保留原始条目关联的批处理结果，不携带顶层网络错误中的敏感请求数据。 */
export interface BatchExecutionOutcome<T> {
  /** 原始输入与请求，用于生成稳定索引和 ID 映射。 */
  entry: T;
  /** 当前条目执行状态。 */
  state: BatchExecutionState;
  /** 仅在收到结构完整的对应子响应时保留。 */
  response?: WordPressBatchSubresponse;
}

/**
 * 预检全部分块后顺序执行；传输失败或无法对应响应时保留先前结果，当前块标未知，后续不执行。
 * 单个有效失败响应不会阻止后续块。不得重试任何块，避免重复创建。
 */
export async function executeWordPressBatch<T extends { request: WordPressBatchRequest }>(
  client: WordPressClient,
  entries: readonly T[],
  label: string,
  confirmsSuccess: (body: Record<string, unknown>, entry: T) => boolean,
  limits: BatchLimits,
): Promise<BatchExecutionOutcome<T>[]> {
  const chunks = chunkWordPressBatchEntries(entries, label, limits);
  const outcomes: BatchExecutionOutcome<T>[] = [];
  let interrupted = false;
  for (const chunk of chunks) {
    if (interrupted) {
      outcomes.push(...chunk.map((entry) => ({ entry, state: "not_executed" as const })));
      continue;
    }
    let batch: BatchResult<Record<string, unknown>>;
    const offset = outcomes.length;
    try {
      batch = await client.batch<Record<string, unknown>>(
        chunk.map((entry, index) => ({ id: String(offset + index), request: entry.request })),
        { validation: "normal", retryAttempts: 0 },
      );
      if (
        batch.items.length !== chunk.length ||
        batch.items.some((item, index) => item.id !== String(offset + index))
      ) {
        throw new Error("Unmatched batch responses");
      }
    } catch {
      outcomes.push(...chunk.map((entry) => ({ entry, state: "unknown" as const })));
      interrupted = true;
      continue;
    }
    for (const [index, entry] of chunk.entries()) {
      const item = batch.items[index];
      if (item.state === "failed" && item.error.code === "BATCH_VALIDATION_ABORTED") {
        outcomes.push({ entry, state: "not_executed" });
        continue;
      }
      const response: WordPressBatchSubresponse | undefined =
        item.state === "succeeded"
          ? { status: item.response.status, body: item.response.data }
          : item.error instanceof HttpError
            ? { status: item.error.status, body: item.error.responseBody }
            : undefined;
      if (response && isSuccessfulWordPressBatchResponse(response) && confirmsSuccess(response.body, entry)) {
        outcomes.push({ entry, state: "succeeded", response });
      } else if (response && response.status >= 400 && response.status <= 599) {
        outcomes.push({ entry, state: "failed", response });
      } else {
        outcomes.push({ entry, state: "unknown" });
        interrupted = true;
      }
    }
  }
  return outcomes;
}
