import test from "node:test";
import assert from "node:assert/strict";
import { realpath, mkdir, stat, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pullElementorPage, pushElementorPage } from "../../../features/extension/elementor/service.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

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
    return jsonResponse(request.init.method === "POST" ? { id: 6, elementor_saved: true, conditions_saved: false, conditions_cache_regenerated: false } : entity);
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
  await assert.rejects(pullElementorPage(mock.client, { postId: 6 }, { projectDirectory: directory }), /require a connection site URL/);
});


test("Elementor 每次读写选择项目交换目录，新增 .agents 后切换且拒绝旧目录和越界路径", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-exchange-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { siteUrl: "https://example.test", projectDirectory: directory };
  const mock = mockClient(() => jsonResponse({ id: 6, meta: { _elementor_data: "[]", _elementor_edit_mode: "builder", _elementor_template_type: "wp-page" } }));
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