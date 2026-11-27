import assert from "node:assert/strict";
import test from "node:test";
import { createBatchRequest, parseBatchResponse } from "../../core/wordpress/rest/batch.js";
import { CoreError } from "../../core/errors/base-error.js";
import { WordPressError } from "../../core/wordpress/rest/wordpress-error.js";
import type {
  BatchRequestItem,
  WordPressBatchResponseBody
} from "../../core/wordpress/rest/contracts/batch.js";
import type { RestResponse } from "../../core/wordpress/rest/contracts/response.js";

/** 批量成功子响应使用的最小资源结构。 */
interface BatchResourceData {
  /** 资源的 WordPress 数字 ID。 */
  id: number;
}

/** 创建批量接口测试使用的请求项。 */
function createItems(): BatchRequestItem[] {
  return [
    {
      id: "list",
      request: {
        method: "GET",
        path: "wp/v2/posts",
        query: { page: 2, include: [3, 5] },
        authenticated: false
      }
    },
    {
      id: "create",
      request: {
        method: "POST",
        path: "/wp/v2/posts",
        headers: { "X-Request-Id": "create-1" },
        body: { title: "批量文章", status: "draft" }
      }
    }
  ];
}

/** 创建解析测试使用的 batch/v1 外层通信响应。 */
function createOuterResponse(
  data: WordPressBatchResponseBody
): RestResponse<WordPressBatchResponseBody> {
  return {
    status: 207,
    statusText: "Multi-Status",
    ok: true,
    url: "https://example.com/wp-json/batch/v1",
    headers: { "content-type": "application/json" },
    data
  };
}

/** 验证所有子请求会被封装到一个 batch/v1 POST 请求中。 */
test("createBatchRequest 构建单次 WordPress 批量请求", () => {
  const request = createBatchRequest(createItems(), {
    validation: "require-all-validate",
    timeoutMs: 5_000
  });

  assert.equal(request.method, "POST");
  assert.equal(request.path, "batch/v1");
  assert.equal(request.authenticated, true);
  assert.equal(request.timeoutMs, 5_000);
  assert.deepEqual(request.body, {
    validation: "require-all-validate",
    requests: [
      {
        method: "GET",
        path: "/wp/v2/posts?page=2&include=3&include=5"
      },
      {
        method: "POST",
        path: "/wp/v2/posts",
        headers: { "X-Request-Id": "create-1" },
        body: { title: "批量文章", status: "draft" }
      }
    ]
  });
});

/** 验证全部公开子请求不会强制外层批量请求携带认证。 */
test("createBatchRequest 支持公开批量请求", () => {
  const request = createBatchRequest([
    { id: "public", request: { method: "GET", path: "wp/v2/types", authenticated: false } }
  ]);

  assert.equal(request.authenticated, false);
});

/** 验证批量项不能配置仅适用于整个批次的传输选项。 */
test("createBatchRequest 拒绝子请求级传输配置", () => {
  assert.throws(
    () => createBatchRequest([
      { id: "invalid", request: { method: "GET", path: "wp/v2/posts", timeoutMs: 100 } }
    ]),
    /configure them on BatchOptions/
  );
});

/** 验证重复标识、绝对地址和非 JSON 对象请求体会被拒绝。 */
test("createBatchRequest 校验批量子请求", () => {
  assert.throws(
    () => createBatchRequest([
      { id: "same", request: { method: "GET", path: "wp/v2/posts" } },
      { id: "same", request: { method: "GET", path: "wp/v2/pages" } }
    ]),
    /Duplicate batch item ID/
  );
  assert.throws(
    () => createBatchRequest([
      { id: "absolute", request: { method: "GET", path: "https://example.com/wp-json/wp/v2/posts" } }
    ]),
    /must use a relative path/
  );
  assert.throws(
    () => createBatchRequest([
      { id: "form", request: { method: "POST", path: "wp/v2/posts", body: new FormData() } }
    ]),
    /plain JSON object/
  );
});

/** 验证子响应会按输入顺序映射为成功结果和 WordPress 错误。 */
test("parseBatchResponse 解析逐项结果", () => {
  const items = createItems();
  const result = parseBatchResponse<BatchResourceData>(items, createOuterResponse({
    responses: [
      {
        status: 200,
        headers: { "X-WP-Total": "1" },
        body: { id: 3 }
      },
      {
        status: 400,
        headers: {},
        body: {
          code: "rest_invalid_param",
          message: "参数无效。",
          data: { status: 400 }
        }
      }
    ]
  }));

  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.items.map((item) => item.state), ["succeeded", "failed"]);
  const succeeded = result.items[0];
  const failed = result.items[1];
  assert.equal(succeeded.state, "succeeded");
  assert.equal(failed.state, "failed");
  if (succeeded.state !== "succeeded" || failed.state !== "failed") {
    throw new Error("Batch result states did not match the expected success and failure order.");
  }
  assert.equal(succeeded.response.data.id, 3);
  assert.equal(succeeded.response.headers["x-wp-total"], "1");
  assert.equal(succeeded.response.url, "https://example.com/wp-json/wp/v2/posts?page=2&include=3&include=5");
  assert.ok(failed.error instanceof WordPressError);
});

/** 验证子响应数量与请求数量不一致时拒绝返回不可靠结果。 */
test("parseBatchResponse 拒绝数量不一致的响应", () => {
  assert.throws(
    () => parseBatchResponse(createItems(), createOuterResponse({ responses: [] })),
    (error: unknown) => error instanceof CoreError && error.code === "INVALID_BATCH_RESPONSE"
  );
});

/** WordPress REST 批量请求测试。 */
