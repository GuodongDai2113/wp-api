import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { realpath, mkdir, stat, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { uploadMedia, batchImportMedia } from "../../features/media/service.js";
import { installPackage, activatePackage } from "../../features/packages/service.js";
import { pullElementorPage, pushElementorPage } from "../../features/elementor/service.js";
import { queryLinks, replaceLinks } from "../../features/content/service.js";
import { mockClient, jsonResponse, requestBody, type CapturedRequest } from "./helpers.js";

/** 检查实际发送字节符合本机 Chufan v1 的签名协议。 */
function assertSignature(request: CapturedRequest): void {
  const headers = new Headers(request.init.headers);
  const body = typeof request.init.body === "string" ? request.init.body : Buffer.from(request.init.body as Uint8Array);
  const payload = [request.init.method, request.url.pathname.replace("/site/wp-json", ""), headers.get("X-Chufan-Timestamp"),
    headers.get("X-Chufan-Nonce"), createHash("sha256").update(body).digest("hex")].join("\n");
  assert.equal(headers.get("X-Chufan-Signature"), createHmac("sha256", "sign-secret").update(payload).digest("hex"));
}

test("位图上传在 feature 转换 WebP 并保留 post=0 和分类元数据", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-media-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "image.png");
  await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toFile(file);
  const mock = mockClient((request, index) => index === 0 ? jsonResponse({ id: 5, source_url: "https://example.test/image.webp" })
    : jsonResponse({ id: 5, ...requestBody(request) }));
  const result = await uploadMedia(mock.client, { filePath: file, post: 0, altText: "说明", categories: [3] });
  assert.equal(result.id, 5);
  assert.equal(mock.requests[0].url.searchParams.get("post"), "0");
  assert.equal(new Headers(mock.requests[0].init.headers).get("Content-Type"), "image/webp");
  assert.match(new Headers(mock.requests[0].init.headers).get("Content-Disposition")!, /image.webp/);
  const metadata = await sharp(Buffer.from(mock.requests[0].init.body as Uint8Array)).metadata();
  assert.equal(metadata.format, "webp");
  assert.deepEqual(requestBody(mock.requests[1]), { alt_text: "说明", media_category: [3] });
});

for (const cleanupSucceeds of [true, false]) {
  test(`元数据失败后清理${cleanupSucceeds ? "成功" : "未知"}，回执提示已创建附件 ID`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "wp-api-cleanup-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, "image.gif");
    await writeFile(file, Buffer.from("GIF89a"));
    const mock = mockClient((_, index) => index === 0 ? jsonResponse({ id: 12 }) : index === 2 && cleanupSucceeds
      ? jsonResponse({ deleted: true }) : jsonResponse({ code: "rest_forbidden", message: "Denied" }, 403));
    const result = await batchImportMedia(mock.client, { items: [{ filePath: file, altText: "说明" }] });
    assert.equal(result.failed, 1);
    assert.match(result.items[0].error!, /Media 12 was uploaded/);
    assert.match(result.items[0].error!, cleanupSucceeds ? /attachment deleted/ : /cleanup unconfirmed/);
    assert.equal(mock.requests.length, 3);
    assert.equal(mock.requests[2].init.method, "DELETE");
  });
}

test("主题 ZIP 原始字节与激活 JSON 的 Chufan 签名正确，插件经临时媒体安装后清理", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-package-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "demo.zip");
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]);
  await writeFile(file, bytes);
  const mock = mockClient((request) => {
    if (request.url.pathname.endsWith("wp/v2/plugins")) return jsonResponse([{ plugin: "chufan/chufan", status: "active" }]);
    if (request.url.pathname.endsWith("wp/v2/media")) return jsonResponse({ id: 77, source_url: "https://example.test/demo.zip" });
    if (request.init.method === "DELETE") return jsonResponse({ deleted: true });
    assertSignature(request);
    return jsonResponse({ success: true });
  });
  await installPackage(mock.client, { packageType: "theme", file }, "sign-secret");
  assert.deepEqual(Buffer.from(mock.requests[1].init.body as Uint8Array), bytes);
  assert.equal(new Headers(mock.requests[1].init.headers).get("X-Chufan-Theme-Slug"), "demo");
  await activatePackage(mock.client, { packageType: "theme", package: "demo" }, "sign-secret");
  await installPackage(mock.client, { packageType: "plugin", file }, "sign-secret");
  assert.deepEqual(requestBody(mock.requests[6]), { plugin_name: "demo", package_url: "https://example.test/demo.zip" });
  assert.equal(mock.requests[7].init.method, "DELETE");
  assert.equal(mock.requests[7].url.pathname, "/site/wp-json/wp/v2/media/77");
});

test("缺失 Chufan 配置或插件未启用时不会上传，拒绝伪装 ZIP", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-package-check-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "demo.zip");
  await writeFile(file, "not a zip");
  const active = mockClient(() => jsonResponse([{ plugin: "chufan/chufan", status: "active" }]));
  await assert.rejects(installPackage(active.client, { packageType: "plugin", file }), /password is required/);
  await assert.rejects(installPackage(active.client, { packageType: "theme", file }, "secret"), /not a valid ZIP/);
  assert.ok(active.requests.every((request) => request.init.method === "GET"));
  const inactive = mockClient(() => jsonResponse([]));
  await assert.rejects(installPackage(inactive.client, { packageType: "plugin", file }, "secret"), /not installed and active/);
  assert.equal(inactive.requests.length, 1);
});

test("Elementor 模板与数组文件可直接拉取和上传，且不改写输入文件", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-elementor-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "elementor-page", "page.json");
  let entity = { id: 6, title: { raw: "测试页面" }, meta: {
    _elementor_data: JSON.stringify([{ id: "abc1234", elType: "container", settings: {}, elements: [] }]),
    _elementor_page_settings: { background_color: "#fff" }, _elementor_template_type: "wp-page", _elementor_edit_mode: "builder"
  } };
  const mock = mockClient((request) => {
    if (request.init.method === "DELETE") return jsonResponse({ success: true });
    if (request.init.method === "POST") {
      const body = requestBody(request);
      entity = { ...entity, title: { raw: typeof body.title === "string" ? body.title : entity.title.raw },
        meta: { ...entity.meta, ...body.meta as typeof entity.meta } };
    }
    return jsonResponse(entity);
  });
  const options = { siteUrl: "https://example.test/site/", projectDirectory: directory };
  const pulled = await pullElementorPage(mock.client, { postId: 6, filename: "page.json" }, options);
  assert.equal(pulled.file, await realpath(file));
  const template = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(Object.keys(template), ["title", "type", "version", "page_settings", "content"]);
  assert.equal(template.version, "0.4");
  assert.equal(template.type, "page");
  assert.equal(template.title, "测试页面");
  template.content[0].settings.title = "更新";
  template.page_settings.background_color = "#000";
  template.title = "新标题";
  await writeFile(file, JSON.stringify(template));
  const original = await readFile(file, "utf8");
  const result = await pushElementorPage(mock.client, { postId: 6, file }, options);
  assert.equal(result.match, true);
  assert.equal(result.cache_refreshed, true);
  assert.equal(entity.title.raw, "新标题");
  assert.equal(entity.meta._elementor_page_settings.background_color, "#000");
  assert.equal(await readFile(file, "utf8"), original);
  await assert.rejects(pullElementorPage(mock.client, { postId: 6, filename: "page.json" }, options), /exist/i);
  const dataFile = join(directory, "elementor-page", "data.json");
  await pullElementorPage(mock.client, { postId: 6, format: "data", filename: "data.json" }, options);
  const data = JSON.parse(await readFile(dataFile, "utf8"));
  assert.ok(Array.isArray(data));
  await writeFile(dataFile, "[]");
  await pushElementorPage(mock.client, { postId: 6, file: dataFile }, options);
  assert.equal(entity.meta._elementor_data, "[]");
  assert.equal(entity.title.raw, "新标题");
  assert.equal(entity.meta._elementor_page_settings.background_color, "#000");
  const requestsBefore = mock.requests.length;
  await assert.rejects(pushElementorPage(mock.client, { file }, options), /postId/);
  await writeFile(file, JSON.stringify({ format: "wp-api.elementor-page", version: 1, data: [] }));
  await assert.rejects(pushElementorPage(mock.client, { postId: 6, file }, options), /0.4 template/);
  assert.equal(mock.requests.length, requestsBefore);
  await assert.rejects(pullElementorPage(mock.client, { postId: 6 }), /require a connection site URL/);
});

test("链接查询和替换始终读取原始正文并通过新请求保存", async () => {
  const mock = mockClient((request) => request.init.method === "GET"
    ? jsonResponse({ id: 1, content: { raw: '<p><a href="https://old.test">链接</a></p>' } }) : jsonResponse({ id: 1 }));
  const links = await queryLinks(mock.client, { resource: "posts", id: 1 });
  assert.equal(links.links?.length, 1);
  assert.equal(links.total, 1);
  assert.equal(links.nextOffset, null);
  await replaceLinks(mock.client, { resource: "posts", id: 1, operation: "update", href: "https://old.test", newHref: "https://new.test" });
  assert.equal(mock.requests[1].url.searchParams.get("context"), "edit");
  assert.match(String(requestBody(mock.requests[2]).content), /https:\/\/new.test/);
});


test("Elementor 每次读写选择项目交换目录，新增 .agents 后切换且拒绝旧目录和越界路径", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-exchange-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { siteUrl: "https://example.test", projectDirectory: directory };
  const mock = mockClient(() => jsonResponse({ id: 6, meta: { _elementor_data: "[]" } }));
  const first = await pullElementorPage(mock.client, { postId: 6, format: "data", filename: "page.json" }, options);
  assert.equal(first.file, await realpath(join(directory, "elementor-page", "page.json")));
  await assert.rejects(stat(join(directory, ".agents")), { code: "ENOENT" });
  await pushElementorPage(mock.client, { postId: 6, file: "page.json" }, options);
  await mkdir(join(directory, ".agents"));
  await assert.rejects(pushElementorPage(mock.client, { postId: 6, file: first.file }, options), /exchange directory/);
  await assert.rejects(pushElementorPage(mock.client, { postId: 6, file: "page.json" }, options), /ENOENT/);
  const second = await pullElementorPage(mock.client, { postId: 6, format: "data", filename: "page.json" }, options);
  assert.equal(second.file, await realpath(join(directory, ".agents", "elementor-page", "page.json")));
  await pushElementorPage(mock.client, { postId: 6, file: "page.json" }, options);
  await pushElementorPage(mock.client, { postId: 6, file: second.file }, options);
  await assert.rejects(pushElementorPage(mock.client, { postId: 6, file: "../page.json" }, options), /exchange directory/);
  await assert.rejects(pullElementorPage(mock.client, { postId: 6, filename: "../page.json" }, options), /simple/);
  await assert.rejects(pullElementorPage(mock.client, { postId: 6, outputFile: first.file }, options), /not supported/);
  assert.equal(await readFile(first.file, "utf8"), "[]\n");
});
