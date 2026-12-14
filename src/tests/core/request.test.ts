import assert from "node:assert/strict";
import test from "node:test";
import { WordPressClient, type RestRequest, type WordPressClientOptions } from "../../core/index.js";
import { createClient } from "./helpers.js";

/** 验证公开入口完成子目录 URL、数组查询、认证、请求头和 JSON 正文的组合。 */
test("请求组合并保留显式的零、false 和空字符串", async () => {
  let calls = 0;
  const client = createClient(async (input, init) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(url.pathname, "/site/wp-json/jelly/v1/items");
    assert.deepEqual(url.searchParams.getAll("include[]"), ["3", "8"]);
    assert.equal(url.searchParams.get("page"), "0");
    assert.equal(url.searchParams.get("draft"), "false");
    assert.equal(url.searchParams.get("search"), "");
    assert.equal(url.searchParams.has("missing"), false);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), `Basic ${Buffer.from("editor:secret").toString("base64")}`);
    assert.equal(headers.get("x-mode"), "request");
    assert.match(headers.get("content-type") ?? "", /application\/json/);
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.body, '{"title":"中文","enabled":false}');
    return Response.json({ id: 7 }, { status: 201 });
  }, { authentication: { username: "editor", applicationPassword: "secret" }, defaultHeaders: { "X-Mode": "client" } });
  const result = await client.request<{ id: number }>({
    method: "POST", path: "jelly/v1/items", query: { include: [3, 8], page: 0, draft: false, search: "", missing: null },
    headers: { "x-mode": "request" }, body: { title: "中文", enabled: false }
  });
  assert.equal(result.data.id, 7);
  assert.equal(result.status, 201);
  assert.equal(calls, 1);
});

/** 验证认证可以按请求关闭，Bearer 配置也通过同一公共接口生效。 */
test("认证开关及 Bearer 认证", async () => {
  const seen: Array<string | null> = [];
  const client = createClient(async (_input, init) => {
    seen.push(new Headers(init?.headers).get("authorization"));
    return new Response(null, { status: 204 });
  }, { authentication: { bearerToken: "example-token" } });
  await client.request({ method: "GET", path: "wp/v2/types" });
  await client.request({ method: "GET", path: "wp/v2/types", authenticated: false });
  assert.deepEqual(seen, ["Bearer example-token", null]);
});

/** 验证 JSON 标量与原生请求体不会被错误地二次序列化。 */
test("JSON 标量、二进制、表单和文本请求体", async () => {
  const bytes = new Uint8Array([0, 255, 128]);
  const form = new FormData();
  form.set("title", "测试");
  const bodies: unknown[] = [];
  const client = createClient(async (_input, init) => {
    bodies.push(init?.body);
    if (init?.body === form) assert.equal(new Headers(init.headers).has("content-type"), false);
    return new Response(null, { status: 204 });
  });
  await client.request({ method: "POST", path: "test/v1/raw", body: "hello", bodyFormat: "json" });
  for (const body of [bytes, form, "plain"]) await client.request({ method: "POST", path: "test/v1/raw", body });
  assert.deepEqual(bodies, ['"hello"', bytes, form, "plain"]);
});

/** 验证非法请求在调用传输前被拒绝，避免凭据泄漏或无意写入。 */
for (const [label, request] of Object.entries({
  "覆盖认证头": { method: "GET", path: "wp/v2/posts", headers: { aUtHoRiZaTiOn: "unsafe" } },
  "GET 携带正文": { method: "GET", path: "wp/v2/posts", body: {} },
  "HEAD 携带正文": { method: "HEAD", path: "wp/v2/posts", body: "x" },
  "超时为零": { method: "GET", path: "wp/v2/posts", timeoutMs: 0 },
  "负重试次数": { method: "GET", path: "wp/v2/posts", retryAttempts: -1 },
  "响应预算为零": { method: "GET", path: "wp/v2/posts", maxResponseBytes: 0 },
  "非原始正文": { method: "POST", path: "wp/v2/posts", body: {}, bodyFormat: "raw" },
  "非法解析模式": { method: "GET", path: "wp/v2/posts", responseType: "invalid" }
})) {
  test(`发送前拒绝：${label}`, async () => {
    let calls = 0;
    const client = createClient(async () => { calls++; return Response.json({}); });
    await assert.rejects(client.request(request as RestRequest), TypeError);
    assert.equal(calls, 0);
  });
}

/** 验证绝对路径、路径穿越和内嵌查询参数不能逃逸固定的 REST 根目录。 */
for (const path of ["https://evil.test", "//evil.test", "../admin", "%2e%2e/admin", "%252e%252e/admin", "a\\b", "a%2fb", "posts?q=1", "posts#x"]) {
  test(`拒绝不安全路径：${path}`, async () => {
    let calls = 0;
    const client = createClient(async () => { calls++; return Response.json({}); });
    await assert.rejects(client.request({ method: "GET", path }), TypeError);
    assert.equal(calls, 0);
  });
}

/** 验证非法站点地址、认证和通信预算在实例创建阶段报错。 */
test("构造配置校验", () => {
  const cases: Partial<WordPressClientOptions>[] = [
    { baseUrl: "ftp://example.test" }, { baseUrl: "https://user:secret@example.test" },
    { authentication: { username: "", applicationPassword: "secret" } },
    { authentication: { bearerToken: " " } }, { maxResponseBytes: -1 },
    { communication: { requestTimeoutMs: 0 } }, { communication: { retryAttempts: 0.5 } },
    { communication: { retryDelayMs: -1 } }
  ];
  for (const options of cases) assert.throws(() => new WordPressClient({ baseUrl: "https://example.test", ...options }), TypeError);
});

/** 验证并行多站点实例使用创建时的配置快照，不受调用方后续修改影响。 */
test("多站点配置和请求头隔离", async () => {
  const authentication = { username: "a", applicationPassword: "first" };
  const headers = { "X-Site": "a" };
  const observed: string[] = [];
  const first = createClient(async (input, init) => {
    observed.push(String(input));
    assert.equal(new Headers(init?.headers).get("authorization"), `Basic ${Buffer.from("a:first").toString("base64")}`);
    assert.equal(new Headers(init?.headers).get("x-site"), "a");
    return Response.json("first");
  }, { baseUrl: "https://a.test", authentication, defaultHeaders: headers });
  const second = createClient(async (input, init) => {
    observed.push(String(input));
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    assert.equal(new Headers(init?.headers).has("x-site"), false);
    return Response.json("second");
  }, { baseUrl: "https://b.test" });
  authentication.applicationPassword = "changed";
  headers["X-Site"] = "changed";
  const results = await Promise.all([first.request({ method: "GET", path: "a/v1/items" }), second.request({ method: "GET", path: "b/v1/items" })]);
  assert.deepEqual(results.map((result) => result.data), ["first", "second"]);
  assert.deepEqual(observed.sort(), ["https://a.test/wp-json/a/v1/items", "https://b.test/wp-json/b/v1/items"]);
});
