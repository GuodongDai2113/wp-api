import assert from "node:assert/strict";
import test from "node:test";
import { WordPressRestClient } from "../../core/wordpress/rest/client.js";
import type { FetchImplementation } from "../../core/transport/http.js";

/** 测试中记录的单次 Fetch 调用。 */
interface FetchCall {
  /** Fetch 接收到的请求地址或请求对象。 */
  input: string | URL | Request;
  /** Fetch 接收到的可选请求配置。 */
  init?: RequestInit;
}

/** 测试文章写入请求的请求体。 */
interface CreatePostBody {
  /** 待创建文章的标题。 */
  title: string;
}

/** 测试接口返回的最小资源结构。 */
interface ResourceData {
  /** 资源的 WordPress 数字 ID。 */
  id: number;
}

/** 将测试 Fetch 函数转换为客户端接受的完整 Fetch 类型。 */
function asFetch(
  implementation: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
): FetchImplementation {
  return implementation as FetchImplementation;
}

/** 验证客户端会完成认证、JSON 序列化和统一响应解析。 */
test("WordPressRestClient 完成一次认证写请求", async () => {
  const calls: FetchCall[] = [];
  const mockFetch = asFetch(async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify({ id: 10, title: { rendered: "新文章" } }), {
      status: 201,
      statusText: "Created",
      headers: { "Content-Type": "application/json" }
    });
  });
  const client = new WordPressRestClient({
    baseUrl: "https://example.com",
    authentication: { username: "editor", applicationPassword: "secret" },
    fetchImplementation: mockFetch,
    environment: { retryAttempts: 3, retryDelayMs: 0 }
  });

  const response = await client.request<ResourceData, CreatePostBody>({
    method: "POST",
    path: "wp/v2/posts",
    body: { title: "新文章" }
  });

  assert.equal(response.status, 201);
  assert.equal(response.data.id, 10);
  assert.equal(calls.length, 1);
  assert.equal(String(calls[0].input), "https://example.com/wp-json/wp/v2/posts");
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.body, "{\"title\":\"新文章\"}");
  const headers = new Headers(calls[0].init?.headers);
  assert.equal(headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(
    headers.get("authorization"),
    `Basic ${Buffer.from("editor:secret", "utf8").toString("base64")}`
  );
});

/** 验证客户端会对幂等 GET 的临时服务端错误执行重试。 */
test("WordPressRestClient 重试幂等请求", async () => {
  let calls = 0;
  const client = new WordPressRestClient({
    baseUrl: "https://example.com",
    fetchImplementation: asFetch(async () => {
      calls += 1;
      if (calls === 1) return new Response("temporary", { status: 503 });
      return new Response(JSON.stringify({ id: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }),
    environment: { retryAttempts: 2, retryDelayMs: 0 }
  });

  const response = await client.request<ResourceData>({ method: "GET", path: "wp/v2/posts/1" });

  assert.equal(calls, 2);
  assert.equal(response.data.id, 1);
});

/** 验证客户端不会自动重放可能已经落库的 POST 请求。 */
test("WordPressRestClient 不自动重试写请求", async () => {
  let calls = 0;
  const client = new WordPressRestClient({
    baseUrl: "https://example.com",
    fetchImplementation: asFetch(async () => {
      calls += 1;
      return new Response("temporary", { status: 503 });
    }),
    environment: { retryAttempts: 3, retryDelayMs: 0 }
  });

  await assert.rejects(
    () => client.request({ method: "POST", path: "wp/v2/posts", body: { title: "draft" } }),
    /HTTP request failed with status 503/
  );
  assert.equal(calls, 1);
});

/** 验证客户端只调用一次 batch/v1 并返回逐项成功与失败状态。 */
test("WordPressRestClient 通过单次请求执行批量操作", async () => {
  const calls: FetchCall[] = [];
  const client = new WordPressRestClient({
    baseUrl: "https://example.com",
    fetchImplementation: asFetch(async (input, init) => {
      calls.push({ input, init });
      return new Response(JSON.stringify({
        responses: [
          { status: 200, headers: {}, body: { id: 1 } },
          {
            status: 404,
            headers: {},
            body: { code: "rest_post_invalid_id", message: "missing", data: { status: 404 } }
          },
          { status: 200, headers: {}, body: { id: 3 } }
        ]
      }), {
        status: 207,
        headers: { "Content-Type": "application/json" }
      });
    }),
    environment: { retryAttempts: 0 }
  });

  const result = await client.batch<ResourceData>([
    { id: "first", request: { method: "GET", path: "wp/v2/posts/1" } },
    { id: "second", request: { method: "GET", path: "wp/v2/posts/2" } },
    { id: "third", request: { method: "GET", path: "wp/v2/posts/3" } }
  ]);

  assert.equal(result.succeeded, 2);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.items.map((item) => item.state), ["succeeded", "failed", "succeeded"]);
  assert.equal(calls.length, 1);
  assert.equal(String(calls[0].input), "https://example.com/wp-json/batch/v1");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    requests: [
      { method: "GET", path: "/wp/v2/posts/1" },
      { method: "GET", path: "/wp/v2/posts/2" },
      { method: "GET", path: "/wp/v2/posts/3" }
    ]
  });
});

/** WordPress REST 客户端测试。 */
