import assert from "node:assert/strict";
import test from "node:test";
import { serializeRequestBody } from "../../core/wordpress/rest/body-serializer.js";

/** 验证 JSON 数据会补充内容类型且保留已有请求头。 */
test("serializeRequestBody 序列化 JSON 数据", () => {
  const result = serializeRequestBody({ name: "Jelly" }, { "X-Request-Id": "request-1" });

  assert.equal(result.body, "{\"name\":\"Jelly\"}");
  assert.equal(result.headers["x-request-id"], "request-1");
  assert.equal(result.headers["content-type"], "application/json; charset=utf-8");
});

/** 验证调用方明确提供的内容类型不会被 JSON 默认值覆盖。 */
test("serializeRequestBody 保留已有 Content-Type", () => {
  const result = serializeRequestBody({ value: 1 }, { "Content-Type": "application/merge-patch+json" });

  assert.equal(result.headers["Content-Type"], "application/merge-patch+json");
});

/** 验证原生请求体类型无需再次序列化。 */
test("serializeRequestBody 保留 URLSearchParams", () => {
  const body = new URLSearchParams({ search: "关键词" });
  const result = serializeRequestBody(body);

  assert.equal(result.body, body);
  assert.deepEqual(result.headers, {});
});

/** 验证 undefined 请求体不会生成内容类型或传输数据。 */
test("serializeRequestBody 处理空请求体", () => {
  assert.deepEqual(serializeRequestBody(undefined), { headers: {} });
});

/** 验证循环引用对象会得到明确的序列化异常。 */
test("serializeRequestBody 拒绝循环引用对象", () => {
  const value: Record<string, unknown> = {};
  value.self = value;

  assert.throws(() => serializeRequestBody(value), /must be JSON serializable/);
});

/** WordPress REST 请求正文序列化测试。 */
