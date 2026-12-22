import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { media } from "../../services/index.js";
import { site, page, body, directory } from "./helpers.js";

/** 模拟含插件扩展字段和自定义缩略图的附件。 */
const attachment = {
  /** 附件编号。 */ id: 7,
  /** 原图地址。 */ source_url: "original",
  /** 图片内容类型。 */ mime_type: "image/jpeg",
  /** 显式清空的替代文本。 */ alt_text: "",
  /** 站点自定义属性。 */ pluginKey: "value",
  /** 含自定义尺寸的原生元数据。 */ media_details: {
    sizes: { customSize: { source_url: "small", mime_type: "image/jpeg" } },
  },
};

test("媒体列表和详情还原 SDK 转换过的字段，保留自定义尺寸名称", async (t) => {
  const { client, calls } = site(t, page([attachment]), attachment);
  assert.deepEqual((await media.listMedia(client, { mediaType: "image" })).items, [attachment]);
  assert.deepEqual(await media.getMedia(client, { mediaId: 7, context: "edit" }), attachment);
  assert.equal(calls[0].url.searchParams.get("media_type"), "image");
  assert.equal(calls[1].url.searchParams.get("context"), "edit");
});

test("媒体投影只请求所需父字段并在本地裁剪嵌套结果", async (t) => {
  const { client, calls } = site(t, page([attachment]), { alt_text: "" });
  const result = await media.listMedia(client, { fields: ["media_details.sizes.customSize.source_url"] });
  assert.deepEqual(result.items, [{ media_details: { sizes: { customSize: { source_url: "small" } } } }]);
  assert.equal(calls[0].url.searchParams.get("_fields"), "media_details");
  assert.deepEqual(await media.getMedia(client, { mediaId: 7, fields: ["alt_text"] }), { alt_text: "" });
});

test("标准媒体更新和包含 slug 的更新均只提交一次", async (t) => {
  const { client, calls } = site(t, attachment, attachment);
  await media.updateMedia(client, { mediaId: 7, data: { altText: "", post: 0 } });
  assert.deepEqual(
    await media.updateMedia(client, { mediaId: 7, data: { altText: "图片", slug: "demo" } }),
    attachment,
  );
  assert.deepEqual(body(calls[0]), { alt_text: "", post: 0 });
  assert.deepEqual(body(calls[1]), { alt_text: "图片", slug: "demo" });
  assert.ok(calls.every((c) => c.method === "POST" && c.route === "/wp/v2/media/7"));
});

test("含别名的媒体更新仍拒绝工具未开放的元数据并校验回执编号", async (t) => {
  const { client } = site(t, { id: 8 });
  const data = { slug: "demo", meta: { flag: false } };
  await assert.rejects(media.updateMedia(client, { mediaId: 7, data }), /Unsupported media data field/);
  await assert.rejects(media.updateMedia(client, { mediaId: 7, data: { slug: "demo" } }), /Unexpected media id/);
});

test("单次上传保留中文文件名、原始字节、零值及空文本", async (t) => {
  const filePath = join(await directory(t), "样本.txt");
  await writeFile(filePath, "服务测试");
  const { client, calls } = site(t, attachment);
  assert.deepEqual(await media.uploadMedia(client, { filePath, title: "示例", post: 0, altText: "" }), attachment);
  const form = calls[0].body;
  assert.ok(form instanceof FormData);
  const file = form.get("file");
  assert.ok(file instanceof File);
  assert.equal(file.name, "样本.txt");
  assert.equal(await file.text(), "服务测试");
  assert.equal(form.get("title"), "示例");
  assert.equal(form.get("post"), "0");
  assert.equal(form.get("alt_text"), "");
  assert.equal(calls[0].route, "/wp/v2/media");
});

test("PNG 在独立进程中转换为 WebP，主进程不加载 Sharp 或 libvips", async () => {
  // 使用固定的 2×2 PNG，避免测试进程为了生成样本而加载 Sharp。
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAE0lEQVQImWP4z8DwnwGM/zMwAAAf7gP9qS/A4gAAAABJRU5ErkJggg==",
    "base64",
  );
  const result = await media.prepareMediaImage(png, "图片.png", "image/png");
  assert.equal(result.filename, "图片.webp");
  assert.equal(result.contentType, "image/webp");
  assert.equal(result.convertedToWebp, true);
  assert.equal(result.bytes.toString("ascii", 8, 12), "WEBP");
  const report = process.report.getReport() as {
    /** 当前进程实际加载的动态库路径。 */
    sharedObjects: string[];
  };
  assert.deepEqual(
    report.sharedObjects.filter((path) => /libvips|sharp[^/\\]*\.node$/i.test(path)),
    [],
  );
  const original = await media.prepareMediaImage(result.bytes, result.filename, result.contentType);
  assert.equal(original.bytes, result.bytes);
  assert.equal(original.convertedToWebp, false);
});

test("子进程解码失败时仅上传一次原始 JPEG", async (t) => {
  const filePath = join(await directory(t), "损坏.jpg");
  await writeFile(filePath, "invalid JPEG");
  const { client, calls } = site(t, attachment);
  await media.uploadMedia(client, { filePath });
  const form = calls[0].body;
  assert.ok(form instanceof FormData);
  const file = form.get("file");
  assert.ok(file instanceof File);
  assert.equal(file.name, "损坏.jpg");
  assert.equal(file.type, "image/jpeg");
  assert.equal(await file.text(), "invalid JPEG");
});

test("批量媒体更新保留失败项并继续处理后续项目", async (t) => {
  const { client } = site(t, { id: 99 }, attachment);
  const result = await media.updateMediaItems(client, {
    items: [
      { id: 8, data: { title: "错误编号" } },
      { id: 7, data: { title: "有效" } },
    ],
  });
  assert.deepEqual(result, {
    total: 2,
    succeeded: 1,
    failed: 1,
    items: [
      { index: 0, id: 8, success: false, error: "Unexpected media id." },
      { index: 1, id: 7, success: true, result: attachment },
    ],
  });
});

test("媒体永久删除必须匹配原始附件编号", async (t) => {
  const { client, calls } = site(t, { deleted: true, previous: { id: 9 } }, { deleted: true, previous: attachment });
  await assert.rejects(media.deleteMedia(client, { mediaId: 7, force: true }), /Deletion not confirmed/);
  assert.deepEqual(await media.deleteMedia(client, { mediaId: 7, force: true }), {
    deleted: true,
    previous: attachment,
  });
  assert.ok(calls.every((c) => c.method === "DELETE" && c.url.searchParams.get("force") === "true"));
});
