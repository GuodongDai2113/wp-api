import assert from "node:assert/strict";
import test from "node:test";
import { CoreError, HttpError, WordPressError, NetworkError } from "../../core/index.js";
import { createClient, hasCode } from "./helpers.js";

/** 验证列表响应保留状态、分页及规范化响应头。 */
test("JSON responses and pagination", async () => {
  const client = createClient(async () =>
    Response.json([{ id: 1 }], { headers: { "X-WP-Total": "21", "X-WP-TotalPages": "3", "X-Custom": "value" } }),
  );
  const result = await client.request({ method: "GET", path: "wp/v2/posts" });
  assert.deepEqual(result.data, [{ id: 1 }]);
  assert.deepEqual(result.pagination, { total: 21, totalPages: 3 });
  assert.equal(result.headers["x-custom"], "value");
  assert.equal(result.status, 200);
  assert.equal(result.ok, true);
});

/** 验证不可信的分页头不会产生 NaN、负数或不安全整数。 */
for (const value of ["-1", "1.5", "abc", "9007199254740992"]) {
  test(`Ignore invalid pagination headers: ${value}`, async () => {
    const client = createClient(async () =>
      Response.json([], { headers: { "X-WP-Total": value, "X-WP-TotalPages": "0" } }),
    );
    assert.deepEqual((await client.request({ method: "GET", path: "wp/v2/posts" })).pagination, { totalPages: 0 });
  });
}

/** 验证空响应、文本及二进制模式按契约返回数据。 */
test("Parse empty, text and binary responses", async () => {
  for (const status of [204, 205]) {
    const client = createClient(async () => new Response(null, { status }));
    assert.equal((await client.request({ method: "POST", path: "test/v1/action" })).data, undefined);
  }
  const bytes = new Uint8Array([0, 255, 128, 65]);
  const binary = createClient(
    async () => new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } }),
  );
  assert.deepEqual((await binary.request({ method: "GET", path: "test/v1/file" })).data, bytes);
  const text = createClient(async () => Response.json({ id: 1 }));
  assert.equal((await text.request({ method: "GET", path: "test/v1/text", responseType: "text" })).data, '{"id":1}');
  assert.deepEqual(
    (await text.request({ method: "GET", path: "test/v1/text", responseType: "bytes" })).data,
    new TextEncoder().encode('{"id":1}'),
  );
});

/** 验证 HEAD 的资源长度不会被误认为实际响应体大小。 */
test("HEAD allows large resource Content-Length values", async () => {
  const client = createClient(async () => new Response(null, { headers: { "Content-Length": "1000000" } }));
  assert.equal((await client.request({ method: "HEAD", path: "test/v1/file", maxResponseBytes: 1 })).data, undefined);
});

/** 验证标准 WordPress 错误保留原始错误码、状态与附加数据。 */
test("WordPress error inheritance and data", async () => {
  const payload = {
    code: "rest_invalid_param",
    message: "Invalid parameter",
    data: { status: 400, params: { title: "required" } },
  };
  const client = createClient(async () => Response.json(payload, { status: 400 }));
  await assert.rejects(client.request({ method: "POST", path: "wp/v2/posts" }), (error: unknown) => {
    assert.ok(error instanceof WordPressError && error instanceof HttpError && error instanceof CoreError);
    assert.equal(error.wordpressCode, payload.code);
    assert.equal(error.status, 400);
    assert.deepEqual(error.wordpressData, payload.data);
    assert.deepEqual(error.responseBody, payload);
    assert.equal(error.retryable, false);
    return true;
  });
});

/** 验证非 WordPress 响应和损坏 JSON 分别表达 HTTP 与协议错误。 */
test("HTTP failures remain distinct from invalid JSON", async () => {
  const http = createClient(async () => new Response("unavailable", { status: 503 }));
  await assert.rejects(
    http.request({ method: "POST", path: "test/v1/action" }),
    (error: unknown) => error instanceof HttpError && error.status === 503 && error.responseBody === "unavailable",
  );
  const malformed = createClient(
    async () => new Response("{broken", { headers: { "Content-Type": "application/json" } }),
  );
  await assert.rejects(malformed.request({ method: "GET", path: "test/v1/action" }), hasCode("INVALID_JSON_RESPONSE"));
  const failed = createClient(
    async () => new Response("{broken", { status: 502, headers: { "Content-Type": "application/json" } }),
  );
  await assert.rejects(
    failed.request({ method: "POST", path: "test/v1/action" }),
    (error: unknown) => error instanceof HttpError && error.status === 502 && error.cause instanceof CoreError,
  );
});

/** 验证声明超限和读取期间超限都会释放响应流。 */
for (const declared of [true, false]) {
  test(`Response size limit based on ${declared ? "declared length" : "actual bytes"}`, async () => {
    let cancelled = false;
    const client = createClient(
      async () =>
        new Response(
          new ReadableStream({
            /** 提供超出预算的字节，但保持流打开以验证主动取消。 */
            start(controller) {
              controller.enqueue(new Uint8Array(10));
            },
            /** 记录响应流的资源释放。 */
            cancel() {
              cancelled = true;
            },
          }),
          { headers: declared ? { "Content-Length": "10" } : {} },
        ),
    );
    await assert.rejects(
      client.request({ method: "GET", path: "test/v1/file", maxResponseBytes: 4 }),
      hasCode("RESPONSE_TOO_LARGE"),
    );
    assert.equal(cancelled, true);
  });
}

/** 验证连接失败与正文中途断流都保留底层原因并统一归为网络异常。 */
test("Connection failures and interrupted response streams", async () => {
  const cause = new Error("connection reset");
  const connection = createClient(async () => {
    throw cause;
  });
  const stream = createClient(
    async () =>
      new Response(
        new ReadableStream({
          /** 模拟响应头返回后正文读取失败。 */
          start(controller) {
            controller.error(cause);
          },
        }),
      ),
  );
  for (const client of [connection, stream]) {
    await assert.rejects(
      client.request({ method: "POST", path: "test/v1/action" }),
      (error: unknown) => error instanceof NetworkError && error.cause === cause,
    );
  }
});

/** 验证重定向优先被拒绝，不读取其无效正文，也不会重试。 */
test("Reject redirects after a single request", async () => {
  let calls = 0;
  const client = createClient(
    async (_input, init) => {
      calls++;
      assert.equal(init?.redirect, "manual");
      return new Response("{invalid", {
        status: 302,
        headers: { Location: "https://other.test", "Content-Type": "application/json" },
      });
    },
    { communication: { retryAttempts: 2, retryDelayMs: 0 } },
  );
  await assert.rejects(client.request({ method: "GET", path: "test/v1/redirect" }), hasCode("UNSAFE_REDIRECT"));
  assert.equal(calls, 1);
});
