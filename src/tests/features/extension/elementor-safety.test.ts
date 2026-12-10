import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pullElementorPage, pushElementorPage } from "../../../features/extension/elementor/service.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

for (const status of [409, 404]) {
  test(`Elementor 原生接口返回 ${status} 时不更新基线或刷新缓存`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "elementor-conflict-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const original = JSON.stringify([{ id: "abc", elType: "container", settings: {}, elements: [] }]);
    const mock = mockClient((request) => {
      if (request.init.method === "POST") {
        assert.match(request.url.pathname, /wp\/v2\/elementor_library\/1$/);
        assert.equal(requestBody(request).expected_data, undefined);
        return jsonResponse({ code: status === 409 ? "elementor_conflict" : "rest_no_route", message: "Conflict", data: { status } }, status);
      }
      return jsonResponse({ id: 1, meta: { _elementor_template_type: "section", _elementor_edit_mode: "builder", _elementor_data: original } });
    });
    const options = { siteUrl: "https://example.test", projectDirectory: directory };
    const pulled = await pullElementorPage(mock.client, { postId: 1, postType: "elementor_library", format: "data", filename: "page.json" }, options);
    await writeFile(pulled.file, "[]");
    const before = await readFile(pulled.file, "utf8");
    await assert.rejects(pushElementorPage(mock.client, { postId: 1, postType: "elementor_library", file: pulled.file }, options), /Conflict/);
    assert.equal(await readFile(pulled.file, "utf8"), before);
    assert.deepEqual(mock.requests.map((request) => request.init.method), ["GET", "GET", "POST"]);
  });
}


test("元素语义校验保留，扩展嵌套组件回执标记部分验证", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "elementor-semantics-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { siteUrl: "https://example.test", projectDirectory: directory };
  const root = { id: "12345678", elType: "container", settings: {}, elements: [] };
  for (const element of [
    { ...root, elType: "widgte" },
    { ...root, elType: "widget" },
    { ...root, elType: "widget", widgetType: "heading", elements: [{ ...root, id: "child" }] }
  ]) {
    const mock = mockClient(() => jsonResponse({ meta: { _elementor_edit_mode: "builder", _elementor_data: JSON.stringify([element]) } }));
    const exported = await pullElementorPage(mock.client, { postId: 1, format: "data" }, options);
    await assert.rejects(pushElementorPage(mock.client, { postId: 1, file: exported.file }, options), /elType|widgetType|cannot contain/);
  }
  const tree = [{ ...root, elType: "widget", widgetType: "nested-tabs", elements: [{ ...root, id: "child" }] }];
  const mock = mockClient(() => jsonResponse({ meta: { _elementor_edit_mode: "builder", _elementor_data: JSON.stringify(tree) } }));
  const result = await pullElementorPage(mock.client, { postId: 1, format: "data" }, options);
  assert.equal(result.validation.status, "partial");
  assert.equal(result.validation.settings_schema_verified, false);
});
