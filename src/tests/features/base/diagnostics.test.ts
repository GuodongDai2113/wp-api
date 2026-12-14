import test from "node:test";
import assert from "node:assert/strict";
import { WordPressClient, TimeoutError, NetworkError } from "../../../core/index.js";
import { createDiagnosticFetch } from "../../../mcp/diagnostic-fetch.js";
import { measureToolCall, type ToolDiagnostic } from "../../../mcp/diagnostics.js";
import { jsonResponse } from "../helpers.js";

test("Diagnostics count requests and response bytes without exposing credentials", async () => {
  const reports: ToolDiagnostic[] = [];
  const client = new WordPressClient({
    baseUrl: "https://example.test",
    authentication: { bearerToken: "secret-token" },
    fetchImplementation: createDiagnosticFetch(async () => jsonResponse({ title: "€★" })),
  });
  await measureToolCall(
    "wp_resource_query",
    () => client.request({ method: "GET", path: "wp/v2/posts" }),
    (report) => reports.push(report),
  );
  assert.equal(reports[0].requests, 1);
  assert.equal(reports[0].responseBytes, Buffer.byteLength(JSON.stringify({ title: "€★" })));
  assert.ok(reports[0].upstreamMs > 0);
  assert.doesNotMatch(JSON.stringify(reports), /secret-token/);
});

test("Diagnostic streams propagate timeouts and preserve core error types", async () => {
  let cancelled = false;
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const client = new WordPressClient({
      baseUrl: "https://example.test",
      communication: { requestTimeoutMs: 15, retryAttempts: 0 },
      fetchImplementation: createDiagnosticFetch(
        async () =>
          new Response(
            new ReadableStream({
              /** 不产生数据以模拟响应体停滞。 */
              start() {},
              /** 记录从 core 超时传下来的取消。 */
              cancel() {
                cancelled = true;
              },
            }),
          ),
      ),
    });
    await assert.rejects(client.request({ method: "GET", path: "wp/v2/posts" }), TimeoutError);
    assert.equal(cancelled, true);
  } finally {
    clearTimeout(keepAlive);
  }
});

test("Diagnostics preserve network errors and send writes only once", async () => {
  let count = 0;
  const failure = new Error("transport failure");
  const client = new WordPressClient({
    baseUrl: "https://example.test",
    fetchImplementation: createDiagnosticFetch(async () => {
      count++;
      throw failure;
    }),
  });
  await assert.rejects(
    client.request({ method: "POST", path: "wp/v2/posts", body: {} }),
    (error: unknown) => error instanceof NetworkError && error.cause === failure,
  );
  assert.equal(count, 1);
});
