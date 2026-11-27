import assert from "node:assert/strict";
import test from "node:test";
import { normalizeRequest } from "../../core/wordpress/rest/request-builder.js";
import { createRequestBuilderOptions } from "./helpers.js";

/** 验证 GET 请求会组合 URL、查询参数、认证头和默认重试配置。 */
test("normalizeRequest 构建带认证的 GET 请求", () => {
  const normalized = normalizeRequest(
    {
      method: "GET",
      path: "/wp/v2/posts",
      query: { page: 2, include: [3, 5], ignored: undefined }
    },
    createRequestBuilderOptions({
      authentication: { username: "editor", applicationPassword: "app password" }
    })
  );

  assert.equal(normalized.method, "GET");
  assert.equal(normalized.url, "https://example.com/wp-json/wp/v2/posts?page=2&include=3&include=5");
  assert.equal(normalized.headers.accept, "application/json");
  assert.equal(
    normalized.headers.authorization,
    `Basic ${Buffer.from("editor:app password", "utf8").toString("base64")}`
  );
  assert.equal(normalized.timeoutMs, 1_000);
  assert.equal(normalized.retryAttempts, 2);
});

/** 验证普通对象会序列化为 JSON，且 POST 默认不会自动重试。 */
test("normalizeRequest 序列化 POST 请求体且禁用默认重试", () => {
  const normalized = normalizeRequest(
    {
      method: "POST",
      path: "wp/v2/posts",
      body: { title: "测试文章", status: "draft" },
      authenticated: false
    },
    createRequestBuilderOptions()
  );

  assert.equal(normalized.body, JSON.stringify({ title: "测试文章", status: "draft" }));
  assert.equal(normalized.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(normalized.retryAttempts, 0);
  assert.equal("authorization" in normalized.headers, false);
});

/** 验证调用方可以对写请求显式启用重试。 */
test("normalizeRequest 保留显式写请求重试次数", () => {
  const normalized = normalizeRequest(
    { method: "PATCH", path: "wp/v2/posts/1", body: {}, retryAttempts: 1 },
    createRequestBuilderOptions()
  );

  assert.equal(normalized.retryAttempts, 1);
});

/** 验证 GET 和 HEAD 请求不允许携带请求体。 */
test("normalizeRequest 拒绝 GET 请求体", () => {
  assert.throws(
    () => normalizeRequest({ method: "GET", path: "wp/v2/posts", body: {} }, createRequestBuilderOptions()),
    /GET requests must not contain a body/
  );
});

/** 验证认证头只能由客户端认证配置统一生成。 */
test("normalizeRequest 拒绝调用方注入 Authorization", () => {
  assert.throws(
    () => normalizeRequest(
      { method: "GET", path: "wp/v2/posts", headers: { Authorization: "Bearer unsafe" } },
      createRequestBuilderOptions()
    ),
    /Authorization header must be configured/
  );
});

/** 验证非法的请求级超时和重试配置会在发送前被拒绝。 */
test("normalizeRequest 校验请求级数值选项", () => {
  assert.throws(
    () => normalizeRequest({ method: "GET", path: "wp/v2/posts", timeoutMs: 0 }, createRequestBuilderOptions()),
    /Request timeout/
  );
  assert.throws(
    () => normalizeRequest({ method: "GET", path: "wp/v2/posts", retryAttempts: -1 }, createRequestBuilderOptions()),
    /Retry attempts/
  );
});

/** WordPress REST 请求构建测试。 */
