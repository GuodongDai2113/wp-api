import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import { WordPressClient, createWordPressClient } from "../../core/index.js";

test("Enumeration, spreads, JSON and logging omit credentials", () => {
  const client = new WordPressClient({
    name: " demo ",
    baseUrl: "https://example.test/site/",
    authentication: { username: "private-user", applicationPassword: "private-password" },
  });
  const summary = { name: "demo", siteUrl: "https://example.test/site" };
  assert.deepEqual({ ...client }, summary);
  assert.deepEqual(JSON.parse(JSON.stringify(client)), summary);
  assert.doesNotMatch(inspect(client, { showHidden: true, depth: 10 }), /private-user|private-password/);
});

test("External configuration changes leave authentication, headers and retry limits intact", async () => {
  const authentication = { username: "original", applicationPassword: "original-secret" };
  const headers = { "X-Client": "original" };
  const communication = { retryAttempts: 0, retryDelayMs: 0 };
  let requests = 0;
  const client = new WordPressClient({
    baseUrl: "https://example.test",
    authentication,
    defaultHeaders: headers,
    communication,
    /** 检查构造时快照，并返回可重试错误以检查预算。 */
    fetchImplementation: async (_url, init) => {
      requests++;
      assert.equal(new Headers(init?.headers).get("x-client"), "original");
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        `Basic ${Buffer.from("original:original-secret").toString("base64")}`,
      );
      return new Response(null, { status: 503 });
    },
  });
  authentication.applicationPassword = "changed";
  headers["X-Client"] = "changed";
  communication.retryAttempts = 4;
  await assert.rejects(client.request({ method: "GET", path: "wp/v2/posts" }));
  assert.equal(requests, 1);
});

test("Omitted and undefined values use the default transport policy", async () => {
  let requests = 0;
  const client = new WordPressClient({
    baseUrl: "https://example.test",
    communication: { requestTimeoutMs: undefined, retryAttempts: undefined, retryDelayMs: 0 },
    /** 第二次请求成功以确认默认读取重试仍然生效。 */
    fetchImplementation: async () => new Response(null, { status: ++requests === 1 ? 503 : 204 }),
  });
  assert.equal((await client.request({ method: "GET", path: "wp/v2/posts" })).status, 204);
  assert.equal(requests, 2);
});

/** 覆盖客户地址的所有入口，避免直接构造绕过账号加载的地址限制。 */
for (const url of [
  "ftp://example.test",
  "https://user:secret@example.test",
  "https://example.test/?secret=token",
  "https://example.test/#secret",
  "invalid-secret-url",
]) {
  test(`Client URL validation protects input details: ${url.split(":")[0]}`, () => {
    assert.throws(
      () => new WordPressClient({ baseUrl: url }),
      (error: unknown) => error instanceof TypeError && !String(error).includes("secret"),
    );
    assert.throws(
      () => createWordPressClient({ name: "demo", siteUrl: url, username: "admin", appPassword: "secret" }),
      TypeError,
    );
  });
}

test("Same-origin path overrides and anonymous requests preserve subsequent authentication", async () => {
  const observed: Array<string | null> = [];
  const client = createWordPressClient(
    { name: "demo", siteUrl: "https://example.test/old", username: "admin", appPassword: "secret" },
    "https://example.test/new/",
    {
      /** 每次调用捕获认证头，验证匿名开关只作用于单次请求。 */
      fetchImpl: async (url, init) => {
        assert.equal(String(url), "https://example.test/new/wp-json/wp/v2/posts");
        observed.push(new Headers(init?.headers).get("authorization"));
        return Response.json([]);
      },
    },
  );
  await client.request({ method: "GET", path: "wp/v2/posts", authenticated: false });
  await client.request({ method: "GET", path: "wp/v2/posts" });
  assert.deepEqual(observed, [null, `Basic ${Buffer.from("admin:secret").toString("base64")}`]);
});
