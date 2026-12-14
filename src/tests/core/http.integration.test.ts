import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { WordPressClient, TimeoutError } from "../../core/index.js";
import { hasCode } from "./helpers.js";

/** 使用真实本机 HTTP 服务验证原生 Fetch；不依赖外部站点或真实凭据。 */
test("Native HTTP transport integration", { timeout: 10000 }, async (t) => {
  let redirected = 0;
  let slowStarted!: () => void;
  const slowRequest = new Promise<void>((resolve) => {
    slowStarted = resolve;
  });
  const server = createServer((request, response) => {
    if (request.url === "/site/wp-json/test/v1/redirect") {
      response.writeHead(302, { Location: "/target" });
      response.end();
      return;
    }
    if (request.url === "/target") {
      redirected++;
      response.end();
      return;
    }
    if (request.url === "/site/wp-json/test/v1/slow") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.write("{");
      slowStarted();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          url: request.url,
          method: request.method,
          authentication: request.headers.authorization,
          contentType: request.headers["content-type"],
          bytes: [...Buffer.concat(chunks)],
        }),
      );
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = new WordPressClient({
    baseUrl: `http://127.0.0.1:${address.port}/site`,
    authentication: { username: "test", applicationPassword: "dummy" },
    communication: { retryAttempts: 0 },
  });
  try {
    /** 验证真实线上收到的 JSON、查询数组和认证信息。 */
    await t.test("JSON writes and authentication", async () => {
      const result = await client.request<EchoResponse>({
        method: "POST",
        path: "test/v1/echo",
        query: { ids: [1, 2] },
        body: { title: "€★" },
      });
      assert.equal(result.data.url, "/site/wp-json/test/v1/echo?ids%5B%5D=1&ids%5B%5D=2");
      assert.equal(result.data.authentication, `Basic ${Buffer.from("test:dummy").toString("base64")}`);
      assert.deepEqual(JSON.parse(Buffer.from(result.data.bytes).toString()), { title: "€★" });
      assert.equal(result.url, `http://127.0.0.1:${address.port}/site/wp-json/test/v1/echo?ids%5B%5D=1&ids%5B%5D=2`);
    });
    /** 验证原生 Fetch 支持带 duplex 配置的流式上传。 */
    await t.test("Streaming binary upload", async () => {
      const body = new ReadableStream({
        /** 将两块不同的二进制数据写入上传流。 */
        start(controller) {
          controller.enqueue(new Uint8Array([0, 255]));
          controller.enqueue(new Uint8Array([128, 42]));
          controller.close();
        },
      });
      const result = await client.request<EchoResponse>({ method: "POST", path: "test/v1/echo", body });
      assert.deepEqual(result.data.bytes, [0, 255, 128, 42]);
    });
    /** 验证 FormData 的 multipart 边界由原生 Fetch 自动生成。 */
    await t.test("Multipart form boundary", async () => {
      const body = new FormData();
      body.set("title", "€★");
      const result = await client.request<EchoResponse>({ method: "POST", path: "test/v1/echo", body });
      assert.match(result.data.contentType ?? "", /^multipart\/form-data; boundary=/);
      assert.match(Buffer.from(result.data.bytes).toString(), /name="title"/);
    });
    /** 验证重定向目标未收到请求。 */
    await t.test("Redirect targets receive no requests", async () => {
      await assert.rejects(client.request({ method: "GET", path: "test/v1/redirect" }), hasCode("UNSAFE_REDIRECT"));
      assert.equal(redirected, 0);
    });
    /** 验证响应头已返回后停滞正文仍然触发超时。 */
    await t.test("Response body timeout", async () => {
      const pending = client.request({ method: "GET", path: "test/v1/slow", timeoutMs: 250 });
      const rejected = assert.rejects(pending, TimeoutError);
      await slowRequest;
      await rejected;
    });
  } finally {
    const closed = new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    server.closeAllConnections();
    await closed;
  }
});

/** 本机回显接口返回的可观测请求数据。 */
interface EchoResponse {
  /** 服务器接收到的相对地址及查询串。 */
  url: string;
  /** 服务器接收到的 HTTP 方法。 */
  method: string;
  /** 服务器接收到的测试认证头。 */
  authentication?: string;
  /** 原生 Fetch 生成或调用方设置的内容类型。 */
  contentType?: string;
  /** 实际传输的原始正文逐字节内容。 */
  bytes: number[];
}
