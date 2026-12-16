import { batchLimits, executeBatch } from "../../../features/base/batch-execution.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chunkWordPressBatchEntries, type WordPressBatchRequest } from "../../../includes/rest/batch.js";
import { batchCreateResources, listResource } from "../../../features/base/resources/service.js";
import { createMenus } from "../../../features/base/menus/service.js";
import { writeJsonArrayAtomically, readJsonObjectArrayFile } from "../../../features/support/files/json.js";
import { readLocalFileWithinLimit } from "../../../features/support/files/binary.js";
import { compactObject } from "../../../includes/objects.js";
import { WordPressClient } from "../../../core/index.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

/** 创建具有独立查询参数的业务批量请求。 */
function entries(count: number): Array<{ request: WordPressBatchRequest }> {
  return Array.from({ length: count }, (_, index) => ({
    request: {
      method: "POST",
      path: `/wp/v2/posts/${index + 1}`,
      query: { _fields: "id,status" },
      body: { title: "Title" },
    },
  }));
}

test("Partial batches preserve item associations and use core query encoding", async () => {
  const mock = mockClient(() =>
    jsonResponse({
      responses: [
        { status: 200, body: { id: 1 } },
        { status: 403, body: { code: "rest_forbidden", message: "Denied" } },
      ],
    }),
  );
  const result = await executeBatch(mock.client, entries(2), "Test", (body) => typeof body.id === "number");
  assert.deepEqual(
    result.map((item) => item.state),
    ["succeeded", "failed"],
  );
  const body = requestBody(mock.requests[0]);
  assert.equal((body.requests as Array<{ path: string }>)[0].path, "/wp/v2/posts/1?_fields=id%2Cstatus");
  assert.equal(body.validation, undefined); // core 省略默认 normal 字段。
});

test("Transport failures preserve earlier results, mark the current chunk unknown and stop retries", async () => {
  const mock = mockClient((request, index) => {
    if (index > 0) throw new Error("network disconnected");
    const requests = requestBody(request).requests as unknown[];
    return jsonResponse({ responses: requests.map((_, item) => ({ status: 200, body: { id: item + 1 } })) });
  });
  const result = await executeBatch(mock.client, entries(51), "Test", () => true);
  assert.equal(mock.requests.length, 2);
  assert.deepEqual(
    result.map((item) => item.state),
    [...Array(25).fill("succeeded"), ...Array(25).fill("unknown"), "not_executed"],
  );
});

test("Validation aborts and malformed responses distinguish skipped and unknown results", async () => {
  const validation = mockClient(() =>
    jsonResponse({
      failed: "validation",
      responses: [null, { status: 400, body: { code: "bad", message: "Invalid" } }],
    }),
  );
  assert.deepEqual(
    (await executeBatch(validation.client, entries(2), "Test", () => true)).map((item) => item.state),
    ["not_executed", "failed"],
  );
  const malformed = mockClient(() => jsonResponse({ responses: [] }));
  assert.deepEqual(
    (await executeBatch(malformed.client, entries(26), "Test", () => true)).map((item) => item.state),
    [...Array(25).fill("unknown"), "not_executed"],
  );
});

test("Business failures preserve confirmed results and stop subsequent chunks", async () => {
  const mock = mockClient(() =>
    jsonResponse({
      responses: Array.from({ length: 25 }, (_, index) => ({ status: 200, body: index === 0 ? {} : { id: index } })),
    }),
  );
  const result = await executeBatch(mock.client, entries(26), "Test", (body) => typeof body.id === "number");
  assert.equal(result[0].state, "unknown");
  assert.equal(result[1].state, "succeeded");
  assert.equal(result[25].state, "not_executed");
});

test("Batch limits use item counts and encoded byte sizes before sending", async () => {
  assert.deepEqual(
    chunkWordPressBatchEntries(entries(26), "Test", batchLimits).map((chunk) => chunk.length),
    [25, 1],
  );
  const huge = entries(1);
  huge[0].request.query = { _fields: "€".repeat(Math.ceil(batchLimits.requestBytes / 9)) };
  const mock = mockClient(() => {
    throw new Error("must not send");
  });
  await assert.rejects(
    executeBatch(mock.client, huge, "Test", () => true),
    /maximum batch request size/,
  );
  assert.equal(mock.requests.length, 0);
});

test("Response timeouts mark the current chunk unknown and stop subsequent chunks", async () => {
  let sent = 0;
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const client = new WordPressClient({
      baseUrl: "https://example.test",
      communication: { requestTimeoutMs: 15 },
      fetchImplementation: async () => {
        sent++;
        return new Response(new ReadableStream(), { headers: { "Content-Type": "application/json" } });
      },
    });
    const result = await executeBatch(client, entries(26), "Test", () => true);
    assert.equal(sent, 1);
    assert.deepEqual(
      result.map((item) => item.state),
      [...Array(25).fill("unknown"), "not_executed"],
    );
  } finally {
    clearTimeout(keepAlive);
  }
});

test("Total size checks cover all entries before any chunk is sent", async () => {
  const requests = entries(4);
  for (const entry of requests) entry.request.body = { title: "a".repeat(7 * 1024 * 1024) };
  const mock = mockClient(() => {
    throw new Error("must not send");
  });
  await assert.rejects(
    executeBatch(mock.client, requests, "Test", () => true),
    /maximum total batch size/,
  );
  assert.equal(mock.requests.length, 0);
});

test("压缩请求对象仅移除未定义字段", () => {
  assert.deepEqual(compactObject({ a: false, b: 0, c: "", d: undefined }), { a: false, b: 0, c: "" });
});

test("File operations enforce bounded reads, exclusive creation and digest checks", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-files-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "data.json");
  /** 生成一条用于验证流式导出和摘要检查的记录。 */
  async function* rows() {
    yield { id: 1 };
  }
  const original = await writeJsonArrayAtomically({ outputFile: file }, rows(), 1024);
  assert.deepEqual(await readJsonObjectArrayFile(file), [{ id: 1 }]);
  await assert.rejects(writeJsonArrayAtomically({ outputFile: file }, rows(), 1024), /already exists/);
  await assert.rejects(readJsonObjectArrayFile(file, { maxBytes: 1 }), /maximum allowed size/);
  await assert.rejects(readLocalFileWithinLimit(file, 1, "Test"), /maximum allowed size/);
  await writeFile(file, "[]");
  await assert.rejects(
    writeJsonArrayAtomically(
      { outputFile: file, overwrite: true, expectedExistingSha256: original.sha256 },
      rows(),
      1024,
    ),
    /changed before atomic replacement/,
  );
  assert.equal(await readFile(file, "utf8"), "[]");
});

test("Resource and menu batches separate query parameters and preserve importable exports", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-batch-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "input.json");
  const mock = mockClient(() => jsonResponse({ responses: [{ status: 201, body: { id: 11 } }] }));
  await writeFile(file, JSON.stringify([{ data: { title: "Title" } }]));
  await batchCreateResources(mock.client, { target: { type: "post", post_type: "post" }, jsonFile: file });
  await writeFile(file, JSON.stringify([{ data: { name: "Menu" } }]));
  await createMenus(mock.client, { target: "menu", jsonFile: file });
  assert.equal(mock.requests.length, 2);
  for (const request of mock.requests) assert.equal(request.url.pathname, "/site/wp-json/batch/v1");
  const outputFile = join(directory, "export.json");
  const read = mockClient(() =>
    jsonResponse([{ id: 9, title: { raw: "Post" }, content: { raw: "Body" }, status: "draft" }], 200, [1, 1]),
  );
  await listResource(read.client, { target: { type: "post", post_type: "post" }, outputFile, exportOnly: true });
  const exported = await readJsonObjectArrayFile(outputFile);
  assert.equal(exported[0].id, 9);
  assert.equal((exported[0].data as Record<string, unknown>).title, "Post");
});
