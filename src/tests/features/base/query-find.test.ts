import test from "node:test";
import assert from "node:assert/strict";
import { findQueryText } from "../../../mcp/support/query-find.js";
import { executeWpApiTool } from "../../../mcp/index.js";
import { toToolResult } from "../../../mcp/result-presenter.js";
import { mockClient, jsonResponse } from "../helpers.js";

test("Literal search preserves Unicode offsets, punctuation and case sensitivity", () => {
  const data = { "a/b~": "😀€★ A.B a.b", unrelated: "axb", empty: null };
  const result = findQueryText(data, { text: "a.b", context: 0 });
  assert.equal(result.total, 2);
  assert.deepEqual(result.matches, [
    { path: "/a~1b~0", start: 5, end: 8, snippetStart: 5, snippet: "A.B" },
    { path: "/a~1b~0", start: 9, end: 12, snippetStart: 9, snippet: "a.b" },
  ]);
  assert.equal(findQueryText(data, { text: "a.b", caseSensitive: true }).total, 1);
  assert.equal(findQueryText(data, { text: "€★" }).total, 1);
});

test("Subtree paths and paginated matches preserve counts and reject similar prefixes and field names", () => {
  const data = { items: [{ title: "x x x", titleExtra: "x" }], x: false };
  const result = findQueryText(data, { text: "x", paths: ["/items/0/title"], limit: 1, offset: 1 });
  assert.equal(result.total, 3);
  assert.equal(result.returned, 1);
  assert.equal(result.nextOffset, 2);
  assert.equal(result.matches[0].start, 2);
  assert.equal(findQueryText(data, { text: "x", paths: [""] }).total, 4);
  assert.equal(findQueryText(data, { text: "missing" }).total, 0);
  assert.equal(findQueryText(data, { text: "x", offset: 10 }).nextOffset, null);
});

test("Search runs before trimming and retains matches and remote pagination", async () => {
  const mock = mockClient(() =>
    jsonResponse([{ id: 8, content: { rendered: "Body with keyword" }, meta: { extra: "Unrelated" } }], 200, [31, 2]),
  );
  const context = { resolveClientImpl: async () => mock.client };
  const input = {
    client: "test",
    operation: "list",
    target: { type: "post", resource: "posts" },
    find: { text: "keyword", context: 0 },
  };
  const data = await executeWpApiTool("wp_resource_query", input, context);
  const delivered = await toToolResult("wp_resource_query", data, context, undefined, "overview", input);
  assert.deepEqual(delivered.structuredContent.result, data);
  const result = data as ReturnType<typeof findQueryText>;
  assert.equal(result.scope, "current_response");
  assert.equal(result.total, 1);
  assert.equal(result.matches[0].path, "/items/0/content/rendered");
  assert.ok(result.pagination);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].url.searchParams.has("_fields"), false);
  assert.equal(JSON.stringify(result).includes("Unrelated"), false);
  const selected = (await executeWpApiTool("wp_resource_query", { ...input, fields: ["id"] }, context)) as ReturnType<
    typeof findQueryText
  >;
  assert.equal(selected.total, 0);
});

test("Invalid searches and unsupported operations fail before connecting", async () => {
  const context = {
    resolveClientImpl: async () => {
      throw new Error("Unexpected connection");
    },
  };
  for (const find of [
    { text: "" },
    { text: "x", limit: 0 },
    { text: "x", paths: ["/bad~2"] },
    { text: "x", extra: true },
  ]) {
    await assert.rejects(
      executeWpApiTool("wp_settings_query", { find }, context),
      (error: Error) => !error.message.includes("Unexpected connection"),
    );
  }
  await assert.rejects(executeWpApiTool("wp_settings_update", { find: { text: "x" } }, context), /find requires/);
  await assert.rejects(
    executeWpApiTool("wp_resource_query", { operation: "count", find: { text: "x" } }, context),
    /find requires/,
  );
  await assert.rejects(
    executeWpApiTool("wp_resource_query", { exportOnly: true, find: { text: "x" } }, context),
    /find requires/,
  );
});
