import { CoreError } from "../errors/base-error.js";

/** 重试执行器的配置。 */
export interface RetryOptions {
  /** 失败后的最大重试次数，不包含首次执行。 */
  attempts: number;
  /** 指数退避的基础延迟，单位为毫秒。 */
  delayMs: number;
  /** 可选取消信号。 */
  signal?: AbortSignal;
  /** 判断指定异常与重试序号是否仍应重试。 */
  shouldRetry?: (error: unknown, retryNumber: number) => boolean;
  /** 每次准备重试时收到通知。 */
  onRetry?: (error: unknown, retryNumber: number, delayMs: number) => void;
}

/** 等待指定时长，并允许通过取消信号提前中断。 */
function delay(durationMs: number, signal?: AbortSignal): Promise<void> {
  if (durationMs <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(signal.reason);

  return new Promise((resolve, reject) => {
    /** 清理计时器和取消监听器。 */
    const cleanup = (): void =>
      signal?.removeEventListener("abort", handleAbort);
    /** 在等待期间收到取消信号时拒绝当前 Promise。 */
    const handleAbort = (): void => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, durationMs);
    signal?.addEventListener("abort", handleAbort, { once: true });
  });
}

/** 使用指数退避执行异步操作，并仅重试明确标记为可重试的异常。 */
export async function executeWithRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  if (!Number.isSafeInteger(options.attempts) || options.attempts < 0) {
    throw new TypeError("Retry attempts must be a non-negative integer.");
  }
  if (!Number.isSafeInteger(options.delayMs) || options.delayMs < 0) {
    throw new TypeError("Retry delay must be a non-negative integer.");
  }

  for (let retryNumber = 0; ; retryNumber += 1) {
    options.signal?.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      const nextRetry = retryNumber + 1;
      const retryable = options.shouldRetry
        ? options.shouldRetry(error, nextRetry)
        : error instanceof CoreError && error.retryable;
      if (!retryable || nextRetry > options.attempts) throw error;

      const waitMs = options.delayMs * 2 ** retryNumber;
      options.onRetry?.(error, nextRetry, waitMs);
      await delay(waitMs, options.signal);
    }
  }
}
