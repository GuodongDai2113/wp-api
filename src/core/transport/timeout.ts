import { TimeoutError } from "../errors/timeout-error.js";

/** 带有释放函数的组合取消信号。 */
export interface TimeoutSignal {
  /** 同时响应外部取消与超时的取消信号。 */
  signal: AbortSignal;
  /** 释放计时器和事件监听器。 */
  dispose(): void;
  /** 判断本次取消是否由超时触发。 */
  didTimeout(): boolean;
}

/** 创建同时受外部取消信号与超时控制的取消信号。 */
export function createTimeoutSignal(timeoutMs: number, externalSignal?: AbortSignal): TimeoutSignal {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("Timeout must be a positive integer.");
  }

  const controller = new AbortController();
  let timedOut = false;

  /** 将外部取消原因转发给内部控制器。 */
  const forwardExternalAbort = (): void => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) forwardExternalAbort();
  else externalSignal?.addEventListener("abort", forwardExternalAbort, { once: true });

  const timer = setTimeout(() => {
    if (controller.signal.aborted) return;
    timedOut = true;
    controller.abort(new TimeoutError(timeoutMs));
  }, timeoutMs);

  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", forwardExternalAbort);
    },
    didTimeout: () => timedOut,
  };
}
