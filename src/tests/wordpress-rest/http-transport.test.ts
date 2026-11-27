import assert from "node:assert/strict";
import test from "node:test";
import { NetworkError } from "../../core/errors/network-error.js";
import { TimeoutError } from "../../core/errors/timeout-error.js";
import { HttpTransport, type FetchImplementation } from "../../core/transport/http.js";
import type { NormalizedRequest } from "../../core/wordpress/rest/contracts/request.js";

/** 创建 HTTP 传输测试使用的规范化 GET 请求。 */
function createRequest(overrides: Partial<NormalizedRequest> = {}): NormalizedRequest {
  return {
    method: "GET",
    url: "https://example.com/wp-json/wp/v2/posts",
    headers: {},
    timeoutMs: 1_000,
    retryAttempts: 0,
    ...overrides
  };
}

/** 将简单测试函数转换为 FetchImplementation 类型。 */
function asFetch(
  implementation: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
): FetchImplementation {
  return implementation as FetchImplementation;
}

/** 验证底层 Fetch 的连接异常会转换为 NetworkError。 */
test("HttpTransport 转换网络异常", async () => {
  const transport = new HttpTransport(asFetch(async () => {
    throw new TypeError("fetch failed");
  }));

  await assert.rejects(
    () => transport.send(createRequest()),
    (error: unknown) => {
      assert.ok(error instanceof NetworkError);
      assert.equal(error.retryable, true);
      assert.equal(error.cause instanceof TypeError, true);
      return true;
    }
  );
});

/** 验证超过请求时限时会中断 Fetch 并转换为 TimeoutError。 */
test("HttpTransport 转换超时异常", async () => {
  const transport = new HttpTransport(asFetch(async (_input, init) => new Promise<Response>((_resolve, reject) => {
    /** 在传输层触发超时取消时拒绝模拟请求。 */
    const handleAbort = (): void => reject(init?.signal instanceof AbortSignal ? init.signal.reason : undefined);
    init?.signal?.addEventListener("abort", handleAbort, { once: true });
  })));

  await assert.rejects(
    () => transport.send(createRequest({ timeoutMs: 10 })),
    (error: unknown) => {
      assert.ok(error instanceof TimeoutError);
      assert.equal(error.timeoutMs, 10);
      return true;
    }
  );
});

/** 验证调用方主动取消时会保留原始取消原因。 */
test("HttpTransport 保留外部取消原因", async () => {
  const controller = new AbortController();
  const cancellation = new Error("cancel request");
  const transport = new HttpTransport(asFetch(async (_input, init) => new Promise<Response>((_resolve, reject) => {
    /** 在外部取消信号传入后拒绝模拟请求。 */
    const handleAbort = (): void => reject(init?.signal instanceof AbortSignal ? init.signal.reason : undefined);
    init?.signal?.addEventListener("abort", handleAbort, { once: true });
  })));
  const operation = transport.send(createRequest({ signal: controller.signal }));

  controller.abort(cancellation);

  await assert.rejects(operation, (error: unknown) => error === cancellation);
});

/** WordPress REST HTTP 传输测试。 */
