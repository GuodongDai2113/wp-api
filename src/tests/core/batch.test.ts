import assert from "node:assert/strict";
import test from "node:test";
import { WordPressError, HttpError, type BatchRequestItem, type BatchOptions } from "../../core/index.js";
import { createClient, hasCode } from "./helpers.js";

/** 创建固定的测试请求项，保证各用例不会共享可变输入。 */
function item(id = "one"): BatchRequestItem {
  return { id, request: { method: "POST", path: "custom/v1/items", body: { title: "€★" } } };
}

/** 验证 batch 只发送一个 HTTP 请求，按输入顺序关联混合结果。 */
test("One batch request handles partial failures", async () => {
  let calls = 0;
  const client = createClient(async (input, init) => {
    calls++;
    assert.equal(String(input), "https://example.test/site/wp-json/batch/v1");
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      requests: [
        { method: "GET", path: "/wp/v2/posts?include%5B%5D=1&include%5B%5D=2" },
        { method: "POST", path: "/custom/v1/items", body: { title: "€★" } },
        { method: "POST", path: "/custom/v1/items", body: { title: "€★" } },
      ],
    });
    return Response.json(
      {
        responses: [
          { status: 200, headers: { "X-WP-Total": "2", "X-WP-TotalPages": "1" }, body: [{ id: 1 }] },
          { status: 400, body: { code: "rest_invalid_param", message: "invalid" } },
          { status: 503, body: "unavailable" },
        ],
      },
      { status: 207 },
    );
  });
  const result = await client.batch([
    { id: "list", request: { method: "GET", path: "wp/v2/posts", query: { include: [1, 2] } } },
    item("wp-error"),
    item("http-error"),
  ]);
  assert.equal(calls, 1);
  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 2);
  assert.deepEqual(
    result.items.map((entry) => [entry.id, entry.state]),
    [
      ["list", "succeeded"],
      ["wp-error", "failed"],
      ["http-error", "failed"],
    ],
  );
  const [success, wp, http] = result.items;
  assert.ok(success.state === "succeeded");
  assert.deepEqual(success.response.pagination, { total: 2, totalPages: 1 });
  assert.ok(wp.state === "failed" && wp.error instanceof WordPressError);
  assert.ok(http.state === "failed" && http.error instanceof HttpError && !(http.error instanceof WordPressError));
});

/** 验证空批次无需网络访问，匿名批次不会携带实例凭据。 */
test("Empty and anonymous batches", async () => {
  let calls = 0;
  const client = createClient(
    async (_input, init) => {
      calls++;
      assert.equal(new Headers(init?.headers).has("authorization"), false);
      return Response.json({ responses: [{ status: 204 }] }, { status: 207 });
    },
    { authentication: { username: "a", applicationPassword: "secret" } },
  );
  assert.deepEqual(await client.batch([]), { items: [], succeeded: 0, failed: 0 });
  assert.equal(calls, 0);
  const entry = item();
  entry.request.authenticated = false;
  await client.batch([entry]);
  assert.equal(calls, 1);
});

/** 验证统一验证失败保留未执行项的 ID 和稳定错误码。 */
test("Validation failures preserve null subresponses", async () => {
  const client = createClient(async (_input, init) => {
    assert.equal(JSON.parse(String(init?.body)).validation, "require-all-validate");
    return Response.json(
      { failed: "validation", responses: [null, { status: 400, body: { code: "invalid", message: "bad" } }] },
      { status: 207 },
    );
  });
  const result = await client.batch([item("blocked"), item("invalid")], { validation: "require-all-validate" });
  assert.equal(result.failed, 2);
  const blocked = result.items[0];
  assert.equal(blocked.id, "blocked");
  assert.ok(blocked.state === "failed" && blocked.error.code === "BATCH_VALIDATION_ABORTED");
});

/** 验证无法可信关联的响应形态一律报协议错误。 */
for (const [name, payload] of Object.entries({
  "missing responses": {},
  "count mismatch": { responses: [] },
  "unexpected null": { responses: [null] },
  "invalid status": { responses: [{ status: 999 }] },
  "string status": { responses: [{ status: "200" }] },
  "invalid headers": { responses: [{ status: 200, headers: { "X-Count": 12 } }] },
})) {
  test(`Reject malformed batch responses: ${name}`, async () => {
    const client = createClient(async () => Response.json(payload, { status: 207 }));
    await assert.rejects(client.batch([item()]), hasCode("INVALID_BATCH_RESPONSE"));
  });
}

/** 验证重复标识、认证混用、传输选项和非对象正文在发送前被拒绝。 */
test("Invalid batches send no requests", async () => {
  let calls = 0;
  const client = createClient(async () => {
    calls++;
    return Response.json({});
  });
  const anonymous = item("anonymous");
  anonymous.request.authenticated = false;
  const invalid: BatchRequestItem[][] = [
    [item("same"), item("same")],
    [item(" ")],
    [item(), anonymous],
    [{ id: "a", request: { method: "GET", path: "https://evil.test" } }],
    [{ id: "a", request: { method: "GET", path: "wp/v2/posts", timeoutMs: 100 } }],
    [{ id: "a", request: { method: "POST", path: "wp/v2/posts", body: [] } }],
    [{ id: "a", request: { method: "GET", path: "wp/v2/posts", headers: { Authorization: "x" } } }],
  ];
  for (const items of invalid) await assert.rejects(client.batch(items), TypeError);
  await assert.rejects(client.batch([item()], { retryAttempts: 1 } as unknown as BatchOptions), TypeError);
  assert.equal(calls, 0);
});

/** 验证批次整体失败不会自动重放任何子请求。 */
test("Outer batch failures are never retried", async () => {
  let calls = 0;
  const client = createClient(
    async () => {
      calls++;
      return new Response("failed", { status: 503 });
    },
    { communication: { retryAttempts: 3, retryDelayMs: 0 } },
  );
  await assert.rejects(client.batch([item()]), HttpError);
  assert.equal(calls, 1);
});

/** 验证等待服务器期间修改原输入不会改变结果关联信息。 */
test("Result IDs and URLs reflect the request snapshot", async () => {
  const items = [item("original")];
  items[0].request.query = { page: 1 };
  const client = createClient(async () => {
    items[0].id = "changed";
    items[0].request.path = "changed/v1/path";
    items[0].request.query = { page: 9 };
    return Response.json({ responses: [{ status: 200, body: {} }] }, { status: 207 });
  });
  const result = await client.batch(items);
  assert.equal(result.items[0].id, "original");
  assert.ok(result.items[0].state === "succeeded");
  assert.match(result.items[0].response.url, /custom\/v1\/items\?page=1$/);
});
