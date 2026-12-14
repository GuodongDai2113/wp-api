import test from "node:test";
import assert from "node:assert/strict";
import { truncate, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { uploadMedia, batchImportMedia } from "../../../features/base/media/service.js";
import { mockClient, jsonResponse, requestBody, type CapturedRequest } from "../helpers.js";
import { executeWpApiTool } from "../../../mcp/index.js";

test("WebP conversion preserves post=0 and native metadata", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-media-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "Product★.png");
  await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } })
    .png()
    .toFile(file);
  const mock = mockClient((request, index) =>
    index === 0
      ? jsonResponse({ id: 5, source_url: "https://example.test/image.webp" })
      : jsonResponse({ id: 5, ...requestBody(request) }),
  );
  const result = await uploadMedia(mock.client, { filePath: file, post: 0, altText: "Description" });
  assert.equal(result.id, 5);
  assert.equal(mock.requests[0].url.searchParams.get("post"), "0");
  const uploadedFile = await readUploadedFile(mock.requests[0]);
  assert.equal(uploadedFile.type, "image/webp");
  assert.equal(uploadedFile.name, "Product★.webp");
  const metadata = await sharp(Buffer.from(await uploadedFile.arrayBuffer())).metadata();
  assert.equal(metadata.format, "webp");
  assert.deepEqual(requestBody(mock.requests[1]), { alt_text: "Description" });
});

/** 使用原生 Request 序列化并重新解析 multipart，验证传输后的多字节文件名、MIME 和文件字节。 */
async function readUploadedFile(request: CapturedRequest): Promise<File> {
  const wireRequest = new Request(request.url, request.init);
  assert.match(wireRequest.headers.get("Content-Type")!, /^multipart\/form-data; boundary=/);
  const wireBytes = await wireRequest.arrayBuffer();
  const parsed = await new Response(wireBytes, { headers: wireRequest.headers }).formData();
  const file = parsed.get("file");
  assert.ok(file instanceof File);
  return file;
}

test("Batch uploads preserve Unicode filenames, extensions and file bytes across formats", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-formats-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const formats = [
    ["Product guide★.PDF", "application/pdf"],
    ["Demo★.mp4", "video/mp4"],
    ["Demo★.mov", "video/quicktime"],
    ["Demo★.webm", "video/webm"],
    ["Audio★.mp3", "audio/mpeg"],
    ["Manual★.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["Data★.csv", "text/csv"],
    ["Files★.zip", "application/zip"],
    ["Animation★.gif", "image/gif"],
    ["Original★.webp", "image/webp"],
    ["Original★.avif", "image/avif"],
  ];
  // 故意使用无法被图片解码器读取的字节，确保这些格式不进入压缩流程。
  const bytes = Buffer.from([0, 255, 128, 10, 13, 42]);
  const items = [];
  for (const [name] of formats) {
    const filePath = join(directory, name);
    await writeFile(filePath, bytes);
    items.push({ filePath });
  }
  const mock = mockClient((_, index) => jsonResponse({ id: index + 1 }));
  const result = await batchImportMedia(mock.client, { items });
  assert.equal(result.succeeded, formats.length);
  assert.equal(result.failed, 0);
  for (const [index, request] of mock.requests.entries()) {
    const file = await readUploadedFile(request);
    assert.equal(file.name, formats[index][0]);
    assert.equal(file.type, formats[index][1]);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  }
});

test("WordPress validates unknown extensions and images that cannot be compressed", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-unrestricted-media-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const mock = mockClient(() =>
    jsonResponse({ code: "rest_upload_sideload_error", message: "WordPress rejected this file type" }, 400),
  );
  for (const name of ["Custom.custom", "Invalid.png"]) {
    const filePath = join(directory, name);
    await writeFile(filePath, "%PDF-1.7");
    await assert.rejects(uploadMedia(mock.client, { filePath }), /WordPress rejected/);
    const file = await readUploadedFile(mock.requests.at(-1)!);
    assert.equal(file.name, name);
    assert.equal(await file.text(), "%PDF-1.7");
    assert.equal(file.type, name.endsWith(".png") ? "image/png" : "application/octet-stream");
  }
  assert.equal(mock.requests.length, 2);
});

test("Videos larger than 50 MiB pass through to WordPress", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-large-media-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "Large video.mp4");
  await writeFile(filePath, "");
  await truncate(filePath, 51 * 1024 * 1024);
  const mock = mockClient((request) => {
    const file = (request.init.body as FormData).get("file");
    assert.ok(file instanceof File);
    assert.equal(file.size, 51 * 1024 * 1024);
    return jsonResponse({ id: 42 });
  });
  assert.equal((await uploadMedia(mock.client, { filePath })).id, 42);
  assert.equal(mock.requests.length, 1);
});

test("Large PNG files retain their format without a full read", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-large-image-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "Large image.png");
  await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } })
    .png()
    .toFile(filePath);
  // 保留可解码 PNG 的内容，扩展尾部以跨过压缩预算，避免无效图片触发回退造成测试误通过。
  await truncate(filePath, 33 * 1024 * 1024);
  const readSpy = t.mock.method(Blob.prototype, "arrayBuffer");
  const mock = mockClient((request) => {
    const file = (request.init.body as FormData).get("file");
    assert.ok(file instanceof File);
    assert.equal(file.name, "Large image.png");
    assert.equal(file.type, "image/png");
    assert.equal(file.size, 33 * 1024 * 1024);
    return jsonResponse({ id: 43 });
  });
  assert.equal((await uploadMedia(mock.client, { filePath })).id, 43);
  assert.equal(readSpy.mock.callCount(), 0);
});

test("Uploads submit explicit empty metadata and skip omitted fields", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-empty-metadata-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "Description.pdf");
  await writeFile(filePath, "%PDF-1.7");
  const mock = mockClient(() => jsonResponse({ id: 44 }));
  await uploadMedia(mock.client, { filePath, title: "", altText: "", caption: "", description: "" });
  assert.equal(mock.requests.length, 2);
  assert.equal(mock.requests[1].url.pathname, "/site/wp-json/wp/v2/media/44");
  assert.deepEqual(requestBody(mock.requests[1]), { title: "", alt_text: "", caption: "", description: "" });
  await uploadMedia(mock.client, { filePath });
  assert.equal(mock.requests.length, 3);
});

test("Mixed single and batch upload fields fail before connection or upload", async () => {
  let resolved = false;
  const context = {
    /** 若参数校验未提前拦截，记录连接解析以暴露潜在远端写入。 */
    resolveClientImpl: async (): Promise<never> => {
      resolved = true;
      throw new Error("Unexpected connection resolution");
    },
  };
  for (const [key, value] of Object.entries({
    filePath: "example.pdf",
    post: 0,
    title: "",
    altText: "",
    caption: "",
    description: "",
  })) {
    await assert.rejects(
      executeWpApiTool(
        "wp_media_upload",
        {
          items: [{ filePath: "example.pdf" }],
          [key]: value,
        },
        context,
      ),
      /single-file fields or items/,
    );
  }
  assert.equal(resolved, false);
});

for (const cleanupSucceeds of [true, false]) {
  test(`Metadata failure reports the attachment ID when cleanup is ${cleanupSucceeds ? "confirmed" : "unknown"}`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "wp-api-cleanup-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, "image.gif");
    await writeFile(file, Buffer.from("GIF89a"));
    const mock = mockClient((_, index) =>
      index === 0
        ? jsonResponse({ id: 12 })
        : index === 2 && cleanupSucceeds
          ? jsonResponse({ deleted: true })
          : jsonResponse({ code: "rest_forbidden", message: "Denied" }, 403),
    );
    const result = await batchImportMedia(mock.client, { items: [{ filePath: file, altText: "Description" }] });
    assert.equal(result.failed, 1);
    assert.match(result.items[0].error!, /Media 12 was uploaded/);
    assert.match(result.items[0].error!, cleanupSucceeds ? /attachment deleted/ : /cleanup unconfirmed/);
    assert.equal(mock.requests.length, 3);
    assert.equal(mock.requests[2].init.method, "DELETE");
  });
}
