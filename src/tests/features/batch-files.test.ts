import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeWordPressBatch, chunkWordPressBatchEntries, isInvalidWordPressPageNumberError, MAX_WORDPRESS_BATCH_REQUEST_BYTES, type WordPressBatchRequest } from "../../mcp/support/wordpress.js";
import { batchCreateResources, listResource } from "../../features/resources/service.js";
import { updateResourceSeo } from "../../features/seo/service.js";
import { createMenus } from "../../features/menus/service.js";
import { readBoundedJsonFileWithMetadata, writeJsonFileAtomically, readJsonObjectArrayFile } from "../../features/support/files/json.js";
import { readLocalFileWithinLimit } from "../../features/support/files/binary.js";
import { forEachDynamicPage } from "../../features/support/pagination.js";
import { compactObject } from "../../features/support/objects.js";
import { ManagedResultStore } from "../../features/results/storage/store.js";
import { WordPressClient, WordPressError } from "../../core/index.js";
import { mockClient, jsonResponse, requestBody } from "./helpers.js";

/** 创建具有独立查询参数的业务批量请求。 */
function entries(count: number): Array<{ request: WordPressBatchRequest }> {
  return Array.from({ length: count }, (_, index) => ({ request: {
    method: "POST", path: `/wp/v2/posts/${index + 1}`, query: { _fields: "id,status" }, body: { title: "标题" }
  } }));
}

test("批量部分成功保留原条目对应关系，实际查询串由 core 编码", async () => {
  const mock = mockClient(() => jsonResponse({ responses: [
    { status: 200, body: { id: 1 } },
    { status: 403, body: { code: "rest_forbidden", message: "Denied" } }
  ] }));
  const result = await executeWordPressBatch(mock.client, entries(2), "测试", (body) => typeof body.id === "number");
  assert.deepEqual(result.map((item) => item.state), ["succeeded", "failed"]);
  const body = requestBody(mock.requests[0]);
  assert.equal((body.requests as Array<{ path: string }>)[0].path, "/wp/v2/posts/1?_fields=id%2Cstatus");
  assert.equal(body.validation, undefined); // core 省略默认 normal 字段。
});

test("分块传输失败保留前块成功，当前块未知，后续不执行且不重试", async () => {
  const mock = mockClient((request, index) => {
    if (index > 0) throw new Error("network disconnected");
    const requests = requestBody(request).requests as unknown[];
    return jsonResponse({ responses: requests.map((_, item) => ({ status: 200, body: { id: item + 1 } })) });
  });
  const result = await executeWordPressBatch(mock.client, entries(51), "测试", () => true);
  assert.equal(mock.requests.length, 2);
  assert.deepEqual(result.map((item) => item.state), [...Array(25).fill("succeeded"), ...Array(25).fill("unknown"), "not_executed"]);
});

test("验证中止与异常响应分别保留未执行及未知语义", async () => {
  const validation = mockClient(() => jsonResponse({ failed: "validation", responses: [null, { status: 400, body: { code: "bad", message: "Invalid" } }] }));
  assert.deepEqual((await executeWordPressBatch(validation.client, entries(2), "测试", () => true)).map((item) => item.state), ["not_executed", "failed"]);
  const malformed = mockClient(() => jsonResponse({ responses: [] }));
  assert.deepEqual((await executeWordPressBatch(malformed.client, entries(26), "测试", () => true)).map((item) => item.state), [...Array(25).fill("unknown"), "not_executed"]);
});

test("业务成功检查不通过时保留同块已确认结果并停止后续分块", async () => {
  const mock = mockClient(() => jsonResponse({ responses: Array.from({ length: 25 }, (_, index) => ({ status: 200, body: index === 0 ? {} : { id: index } })) }));
  const result = await executeWordPressBatch(mock.client, entries(26), "测试", (body) => typeof body.id === "number");
  assert.equal(result[0].state, "unknown");
  assert.equal(result[1].state, "succeeded");
  assert.equal(result[25].state, "not_executed");
});

test("批量条数及真实编码字节限额在发送前检查", async () => {
  assert.deepEqual(chunkWordPressBatchEntries(entries(26), "测试").map((chunk) => chunk.length), [25, 1]);
  const huge = entries(1);
  huge[0].request.query = { _fields: "汉".repeat(Math.ceil(MAX_WORDPRESS_BATCH_REQUEST_BYTES / 9)) };
  const mock = mockClient(() => { throw new Error("must not send"); });
  await assert.rejects(executeWordPressBatch(mock.client, huge, "测试", () => true), /maximum batch request size/);
  assert.equal(mock.requests.length, 0);
});

test("批量响应正文超时标记当前块未知并停止后续块", async () => {
  let sent = 0;
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const client = new WordPressClient({ baseUrl: "https://example.test", communication: { requestTimeoutMs: 15 },
      fetchImplementation: async () => {
        sent++;
        return new Response(new ReadableStream(), { headers: { "Content-Type": "application/json" } });
      }
    });
    const result = await executeWordPressBatch(client, entries(26), "测试", () => true);
    assert.equal(sent, 1);
    assert.deepEqual(result.map((item) => item.state), [...Array(25).fill("unknown"), "not_executed"]);
  } finally { clearTimeout(keepAlive); }
});

test("累计批量字节超限时预检全部条目且不发送任何分块", async () => {
  const requests = entries(4);
  for (const entry of requests) entry.request.body = { title: "a".repeat(7 * 1024 * 1024) };
  const mock = mockClient(() => { throw new Error("must not send"); });
  await assert.rejects(executeWordPressBatch(mock.client, requests, "测试", () => true), /maximum total batch size/);
  assert.equal(mock.requests.length, 0);
});

test("动态分页支持集合缩减、空页和 WordPress 页码越界", async () => {
  const consumed: number[] = [];
  const pages = await forEachDynamicPage({ firstPage: { items: [1], pagination: { totalPages: 4 } },
    loadPage: async () => ({ items: [2], pagination: { totalPages: 2 } }), consumePage: async (items) => { consumed.push(...items); } });
  assert.equal(pages, 2);
  assert.deepEqual(consumed, [1, 2]);
  const error = new WordPressError("page invalid", { status: 400, wordpressCode: "rest_post_invalid_page_number" });
  assert.equal(isInvalidWordPressPageNumberError(error), true);
  assert.equal(await forEachDynamicPage({ firstPage: { items: [1], pagination: { totalPages: 3 } },
    loadPage: async () => { throw error; }, consumePage: async () => {}, isTerminalPageError: isInvalidWordPressPageNumberError }), 1);
  assert.equal(await forEachDynamicPage({ firstPage: { items: [], pagination: { totalPages: 0 } }, loadPage: async () => { throw new Error("unexpected"); }, consumePage: async () => {} }), 0);
  assert.deepEqual(compactObject({ a: false, b: 0, c: "", d: undefined }), { a: false, b: 0, c: "" });
});

test("文件工作流保留有界读取、排他发布及摘要并发保护", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-files-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "data.json");
  await writeJsonFileAtomically({ outputFile: file, value: [{ id: 1 }] });
  const original = await readBoundedJsonFileWithMetadata(file);
  assert.deepEqual(await readJsonObjectArrayFile(file), [{ id: 1 }]);
  await assert.rejects(writeJsonFileAtomically({ outputFile: file, value: [] }), /already exists/);
  await assert.rejects(readBoundedJsonFileWithMetadata(file, { maxBytes: 1 }), /maximum allowed size/);
  await assert.rejects(readLocalFileWithinLimit(file, 1, "Test"), /maximum allowed size/);
  await writeFile(file, "[]");
  await assert.rejects(writeJsonFileAtomically({ outputFile: file, value: {}, overwrite: true, expectedExistingSha256: original.sha256 }), /changed before atomic replacement/);
  assert.equal(await readFile(file, "utf8"), "[]");
  const store = new ManagedResultStore({ resultDirectory: directory });
  const saved = await store.put(JSON.stringify([{ id: 1 }, { id: 2 }]));
  assert.deepEqual((await store.read({ resultId: saved.resultId, limit: 1 })).items, [{ id: 1 }]);
  await writeFile(saved.file_path, "[]");
  await assert.rejects(store.read({ resultId: saved.resultId }), /result_file_unavailable/);
});

test("资源、SEO 和菜单 JSON 批量请求使用独立 query，导出文件保持可回导形状", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-batch-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "input.json");
  const mock = mockClient(() => jsonResponse({ responses: [{ status: 201, body: { id: 11, meta: { rank_math_title: "标题" } } }] }));
  await writeFile(file, JSON.stringify([{ data: { title: "标题" } }]));
  await batchCreateResources(mock.client, { target: { type: "post", resource: "posts" }, jsonFile: file });
  await writeFile(file, JSON.stringify([{ id: 11, title: "标题" }]));
  await updateResourceSeo(mock.client, { resource: "posts", jsonFile: file });
  await writeFile(file, JSON.stringify([{ data: { name: "菜单" } }]));
  await createMenus(mock.client, { jsonFile: file });
  assert.equal(mock.requests.length, 3);
  for (const request of mock.requests) assert.equal(request.url.pathname, "/site/wp-json/batch/v1");
  const outputFile = join(directory, "export.json");
  const read = mockClient(() => jsonResponse([{ id: 9, title: { raw: "文章" }, content: { raw: "正文" }, status: "draft" }], 200, [1, 1]));
  await listResource(read.client, { target: { type: "post", resource: "posts" }, outputFile, exportOnly: true });
  const exported = await readJsonObjectArrayFile(outputFile);
  assert.equal(exported[0].id, 9);
  assert.equal((exported[0].data as Record<string, unknown>).title, "文章");
});
