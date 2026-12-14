import { recordDiagnostic } from "./diagnostics.js";

/** 包装业务 Fetch 以记录请求、解压后字节和完整读取耗时，诊断不得改变通信结果。 */
export function createDiagnosticFetch(implementation: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const started = performance.now();
    recordDiagnostic("requests", 1);
    let completed = false;
    /** 每次请求仅记录一次完成或取消耗时。 */
    const finish = (): void => {
      if (completed) return;
      completed = true;
      recordDiagnostic("upstreamMs", performance.now() - started);
    };
    try {
      const response = await implementation(input, init);
      if (!response.body) {
        finish();
        return response;
      }
      const reader = response.body.getReader();
      const body = new ReadableStream<Uint8Array>(
        {
          /** 按需读取，不提前缓存响应；记录实际读取的解压后字节。 */
          async pull(controller) {
            try {
              const chunk = await reader.read();
              if (chunk.done) {
                finish();
                reader.releaseLock();
                controller.close();
              } else {
                recordDiagnostic("responseBytes", chunk.value.byteLength);
                controller.enqueue(chunk.value);
              }
            } catch (error) {
              finish();
              reader.releaseLock();
              controller.error(error);
            }
          },
          /** 将超时、重定向拒绝或超限取消传递给原始响应流。 */
          async cancel(reason) {
            finish();
            try {
              await reader.cancel(reason);
            } finally {
              reader.releaseLock();
            }
          },
        },
        { highWaterMark: 0 },
      );
      const measured = new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
      for (const key of ["url", "redirected", "type"] as const) {
        Object.defineProperty(measured, key, { value: response[key] });
      }
      return measured;
    } catch (error) {
      finish();
      throw error;
    }
  };
}
