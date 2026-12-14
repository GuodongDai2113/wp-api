import assert from "node:assert/strict";
import test from "node:test";
import { HttpError, NetworkError, TimeoutError, type HttpMethod } from "../../core/index.js";
import { executeWithRetry } from "../../core/transport/retry.js";
import { createTimeoutSignal } from "../../core/transport/timeout.js";
import { createClient } from "./helpers.js";

/** 验证临时读取错误允许重试，而写入方法默认只发送一次。 */
for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as HttpMethod[]) {
  test(`Default retry policy for ${method}`, async () => {
    let calls = 0;
    const client = createClient(
      async () => {
        calls++;
        return new Response(null, { status: calls === 1 ? 503 : 204 });
      },
      { communication: { retryAttempts: 2, retryDelayMs: 0 } },
    );
    if (method === "GET" || method === "HEAD") {
      assert.equal((await client.request({ method, path: "test/v1/resource" })).status, 204);
      assert.equal(calls, 2);
    } else {
      await assert.rejects(client.request({ method, path: "test/v1/resource" }), HttpError);
      assert.equal(calls, 1);
    }
  });
}

/** 验证重试次数不包含首次请求，永久客户端错误不会重试。 */
test("Retry limits and permanent errors", async () => {
  for (const status of [429, 503, 400, 401, 404]) {
    let calls = 0;
    const client = createClient(
      async () => {
        calls++;
        return new Response(null, { status });
      },
      { communication: { retryAttempts: 2, retryDelayMs: 0 } },
    );
    await assert.rejects(client.request({ method: "GET", path: "test/v1/resource" }), HttpError);
    assert.equal(calls, status === 429 || status === 503 ? 3 : 1);
  }
});

/** 验证显式重试覆盖默认策略，但不可重放的流式正文仍被拒绝。 */
test("Explicit write retries protect streaming bodies", async () => {
  let calls = 0;
  const client = createClient(async () => {
    calls++;
    return new Response(null, { status: calls === 1 ? 503 : 204 });
  });
  await client.request({ method: "PUT", path: "test/v1/resource", body: {}, retryAttempts: 1 });
  assert.equal(calls, 2);
  await assert.rejects(
    client.request({ method: "POST", path: "test/v1/stream", body: new ReadableStream(), retryAttempts: 1 }),
    TypeError,
  );
  assert.equal(calls, 2);
});

/** 验证请求已取消时不会访问网络，取消原因保持对象身份。 */
test("Preemptive cancellation prevents requests", async () => {
  const controller = new AbortController();
  const reason = new Error("Cancelled");
  controller.abort(reason);
  let calls = 0;
  const client = createClient(async () => {
    calls++;
    return Response.json({});
  });
  await assert.rejects(
    client.request({ method: "GET", path: "test/v1/resource", signal: controller.signal }),
    (error) => error === reason,
  );
  assert.equal(calls, 0);
});

/** 验证响应头返回后停滞的正文仍受超时约束，且流被主动关闭。 */
test("Response body timeouts release resources", { timeout: 3000 }, async () => {
  let cancelled = false;
  const client = createClient(
    async () =>
      new Response(
        new ReadableStream({
          /** 记录取消释放，正文保持等待状态。 */
          cancel() {
            cancelled = true;
          },
        }),
      ),
  );
  await assert.rejects(
    client.request({ method: "POST", path: "test/v1/action", timeoutMs: 20 }),
    (error: unknown) => error instanceof TimeoutError && error.timeoutMs === 20,
  );
  assert.equal(cancelled, true);
});

/** 验证用户在正文读取期间取消时释放流且不自动重试。 */
test("Users can cancel while reading the response body", { timeout: 3000 }, async () => {
  const controller = new AbortController();
  const reason = new Error("Stopped by the user");
  let cancelled = false;
  let calls = 0;
  let reading!: () => void;
  const started = new Promise<void>((resolve) => {
    reading = resolve;
  });
  const client = createClient(
    async () => {
      calls++;
      return new Response(
        new ReadableStream({
          /** 正文读取开始后通知测试发出取消，避免依赖固定等待时间。 */
          pull() {
            reading();
          },
          /** 记录取消已经释放正文流。 */
          cancel() {
            cancelled = true;
          },
        }),
      );
    },
    { communication: { retryAttempts: 2, retryDelayMs: 0 } },
  );
  const pending = client.request({ method: "GET", path: "test/v1/stream", signal: controller.signal });
  const rejected = assert.rejects(pending, (error) => error === reason);
  await started;
  controller.abort(reason);
  await rejected;
  assert.equal(cancelled, true);
  assert.equal(calls, 1);
});

/** 验证退避增长及最大尝试次数，不等待实际长延迟。 */
test("Retries support exponential backoff and cancellation", async () => {
  const events: number[] = [];
  let calls = 0;
  const value = await executeWithRetry(
    async () => {
      calls++;
      if (calls < 3) throw new NetworkError("temporary");
      return "done";
    },
    {
      attempts: 2,
      delayMs: 1,
      onRetry: (_error, _number, delayMs) => {
        events.push(delayMs);
      },
    },
  );
  assert.equal(value, "done");
  assert.equal(calls, 3);
  assert.deepEqual(events, [1, 2]);
  const controller = new AbortController();
  const reason = new Error("Stop backoff");
  calls = 0;
  await assert.rejects(
    executeWithRetry(
      async () => {
        calls++;
        throw new NetworkError("temporary");
      },
      {
        attempts: 3,
        delayMs: 1000,
        signal: controller.signal,
        /** 在第一次退避即将开始时主动取消。 */
        onRetry() {
          controller.abort(reason);
        },
      },
    ),
    (error) => error === reason,
  );
  assert.equal(calls, 1);
});

/** 验证异常透传、可配置重试判断和非法重试预算。 */
test("Retry executor error handling", async () => {
  const error = new Error("permanent");
  await assert.rejects(
    executeWithRetry(
      async () => {
        throw error;
      },
      { attempts: 3, delayMs: 0 },
    ),
    (actual) => actual === error,
  );
  let calls = 0;
  assert.equal(
    await executeWithRetry(
      async () => {
        if (++calls === 1) throw error;
        return 9;
      },
      { attempts: 1, delayMs: 0, shouldRetry: (actual) => actual === error },
    ),
    9,
  );
  for (const options of [
    { attempts: -1, delayMs: 0 },
    { attempts: 1, delayMs: -1 },
  ]) {
    await assert.rejects(
      executeWithRetry(async () => 1, options),
      TypeError,
    );
  }
});

/** 验证外部取消和清理操作移除监听器，不将外部取消误归类为超时。 */
test("Combined abort signals release listeners", () => {
  const controller = new AbortController();
  const combined = createTimeoutSignal(1000, controller.signal);
  combined.dispose();
  controller.abort(new Error("later"));
  assert.equal(combined.signal.aborted, false);
  const cancelled = createTimeoutSignal(1000, controller.signal);
  assert.equal(cancelled.signal.reason, controller.signal.reason);
  assert.equal(cancelled.didTimeout(), false);
  cancelled.dispose();
  assert.throws(() => createTimeoutSignal(0), TypeError);
});
