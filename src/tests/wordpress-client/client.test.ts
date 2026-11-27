import assert from "node:assert/strict";
import test from "node:test";

import {
  WordPressApiError,
  WordPressClient
} from "../../core/wordpress/client.js";

/** 将受控测试实现转换为原生 Fetch 类型。 */
function asFetch(
  implementation: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
): typeof fetch {
  return implementation as typeof fetch;
}

/** 创建使用固定凭据和受控 Fetch 的高层 WordPress 客户端。 */
function createClient(fetchImpl: typeof fetch, authentication: "basic" | "none" = "basic"): WordPressClient {
  return new WordPressClient({
    baseUrl: "https://example.com",
    username: "editor",
    applicationPassword: "application-password",
    authentication,
    fetchImpl
  });
}

/** 验证高层业务客户端通过核心协议完成认证、序列化和分页解析。 */
test("WordPressClient 复用核心 REST 协议", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const client = createClient(asFetch(async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({ id: 7 }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "X-WP-Total": "12",
        "X-WP-TotalPages": "3"
      }
    });
  }));

  const result = await client.requestApiPath<{ id: number }>("wp/v2/posts", {
    method: "POST",
    query: { context: "edit" },
    body: { title: "Protocol reuse" }
  });

  assert.equal(requestUrl, "https://example.com/wp-json/wp/v2/posts?context=edit");
  assert.equal(requestInit?.redirect, "manual");
  assert.equal(new Headers(requestInit?.headers).get("authorization"), `Basic ${Buffer.from("editor:application-password").toString("base64")}`);
  assert.equal(requestInit?.body, JSON.stringify({ title: "Protocol reuse" }));
  assert.deepEqual(result, { data: { id: 7 }, pagination: { total: 12, totalPages: 3 } });
});

/** 验证公开业务请求仍通过协议层发送且不会携带认证信息。 */
test("WordPressClient 支持公开协议请求", async () => {
  let authorization: string | null = "unexpected";
  const client = createClient(asFetch(async (_input, init) => {
    authorization = new Headers(init?.headers).get("authorization");
    return new Response(JSON.stringify({ namespaces: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  }), "none");

  await client.requestApiPath("", { method: "GET" });
  assert.equal(authorization, null);
});

/** 验证媒体和扩展包使用的原始正文请求同样经过核心协议。 */
test("WordPressClient 通过核心协议发送原始正文", async () => {
  let requestInit: RequestInit | undefined;
  const client = createClient(asFetch(async (_input, init) => {
    requestInit = init;
    return new Response(JSON.stringify({ id: 19 }), {
      status: 201,
      headers: { "Content-Type": "application/json" }
    });
  }));
  const bytes = Buffer.from("binary-content");

  const result = await client.requestApiPathWithRawBody<{ id: number }>("wp/v2/media", {
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes
  });

  assert.equal(requestInit?.redirect, "manual");
  assert.equal(new Headers(requestInit?.headers).get("content-type"), "application/octet-stream");
  assert.equal(requestInit?.body, bytes);
  assert.deepEqual(result.data, { id: 19 });
});

/** 验证高层客户端直接公开核心 batch/v1 协议及逐项结果关联。 */
test("WordPressClient 公开批量协议", async () => {
  const client = createClient(asFetch(async () => new Response(JSON.stringify({
    responses: [
      { status: 201, headers: {}, body: { id: 21 } },
      { status: 400, headers: {}, body: { code: "invalid_item", message: "Invalid item" } }
    ]
  }), {
    status: 207,
    headers: { "Content-Type": "application/json" }
  })));

  const result = await client.batch([
    { id: "create", request: { method: "POST", path: "wp/v2/posts", body: { title: "Created" } } },
    { id: "delete", request: { method: "DELETE", path: "wp/v2/posts/999" } }
  ]);

  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.items[0].state, "succeeded");
  assert.equal(result.items[1].state, "failed");
});

/** 验证核心协议错误会转换为业务层兼容的 WordPressApiError。 */
test("WordPressClient 保留业务错误兼容性", async () => {
  const client = createClient(asFetch(async () => new Response(JSON.stringify({
    code: "rest_forbidden",
    message: "Forbidden",
    data: { status: 403 }
  }), {
    status: 403,
    headers: { "Content-Type": "application/json" }
  })));

  await assert.rejects(
    () => client.request("posts"),
    (error: unknown) => {
      assert.ok(error instanceof WordPressApiError);
      assert.equal(error.status, 403);
      assert.equal(error.code, "rest_forbidden");
      assert.deepEqual(error.data, { status: 403 });
      return true;
    }
  );
});

/** 验证协议层拒绝重定向并映射为原有的 unsafe_redirect 错误。 */
test("WordPressClient 拒绝 REST 重定向", async () => {
  const client = createClient(asFetch(async () => new Response(null, {
    status: 302,
    headers: { Location: "https://other.example/wp-json/" }
  })));

  await assert.rejects(
    () => client.request("posts"),
    (error: unknown) => {
      assert.ok(error instanceof WordPressApiError);
      assert.equal(error.code, "unsafe_redirect");
      assert.equal(error.data?.location, "https://other.example/wp-json/");
      return true;
    }
  );
});
