import assert from "node:assert/strict";
import test from "node:test";
import { parseResponse } from "../../core/wordpress/rest/response-parser.js";
import { HttpError } from "../../core/errors/http-error.js";
import { WordPressError } from "../../core/wordpress/rest/wordpress-error.js";

/** 列表响应测试使用的最小资源结构。 */
interface ListItem {
  /** 资源的 WordPress 数字 ID。 */
  id: number;
}

/** 验证成功 JSON 响应和 WordPress 分页响应头会被统一解析。 */
test("parseResponse 解析 JSON 与分页信息", async () => {
  const response = new Response(JSON.stringify([{ id: 1 }]), {
    status: 200,
    statusText: "OK",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-WP-Total": "23",
      "X-WP-TotalPages": "3"
    }
  });

  const parsed = await parseResponse<ListItem[]>(response);

  assert.deepEqual(parsed.data, [{ id: 1 }]);
  assert.deepEqual(parsed.pagination, { total: 23, totalPages: 3 });
  assert.equal(parsed.status, 200);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.headers["content-type"], "application/json; charset=utf-8");
});

/** 验证无内容响应会返回 undefined 数据。 */
test("parseResponse 解析 204 无内容响应", async () => {
  const parsed = await parseResponse(new Response(null, { status: 204 }));

  assert.equal(parsed.data, undefined);
  assert.equal(parsed.status, 204);
});

/** 验证普通文本响应保持原始文本内容。 */
test("parseResponse 保留文本响应", async () => {
  const parsed = await parseResponse<string>(new Response("ready", {
    status: 200,
    headers: { "Content-Type": "text/plain" }
  }));

  assert.equal(parsed.data, "ready");
});

/** 验证标准 WordPress 错误对象会转换为 WordPressError。 */
test("parseResponse 转换 WordPress 错误", async () => {
  const payload = {
    code: "rest_post_invalid_id",
    message: "无效文章 ID。",
    data: { status: 404 }
  };
  const response = new Response(JSON.stringify(payload), {
    status: 404,
    statusText: "Not Found",
    headers: { "Content-Type": "application/json" }
  });

  await assert.rejects(
    () => parseResponse(response),
    (error: unknown) => {
      assert.ok(error instanceof WordPressError);
      assert.equal(error.wordpressCode, "rest_post_invalid_id");
      assert.equal(error.status, 404);
      assert.equal(error.retryable, false);
      assert.deepEqual(error.wordpressData, { status: 404 });
      return true;
    }
  );
});

/** 验证非 WordPress 的服务端失败会转换为可重试 HttpError。 */
test("parseResponse 转换通用 HTTP 错误", async () => {
  const response = new Response("temporarily unavailable", {
    status: 503,
    statusText: "Service Unavailable"
  });

  await assert.rejects(
    () => parseResponse(response),
    (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 503);
      assert.equal(error.responseBody, "temporarily unavailable");
      assert.equal(error.retryable, true);
      return true;
    }
  );
});

/** 验证声明为 JSON 的无效响应体会给出明确解析异常。 */
test("parseResponse 拒绝无效 JSON", async () => {
  const response = new Response("{invalid", {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });

  await assert.rejects(() => parseResponse(response), /server returned invalid JSON/);
});

/** 验证协议层会在读取过程中阻止超过调用方预算的响应体。 */
test("parseResponse 限制响应体字节数", async () => {
  const response = new Response("response-too-large", {
    status: 200,
    headers: { "Content-Type": "text/plain" }
  });

  await assert.rejects(() => parseResponse(response, 4), /exceeds 4 bytes/);
});

/** WordPress REST 响应解析测试。 */
