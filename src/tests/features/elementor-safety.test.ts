import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pullElementorPage, inspectElementorPage, editElementorPage, pushElementorPage } from "../../features/elementor/service.js";
import type { ElementorElement } from "../../features/elementor/document.js";
import { mockClient, jsonResponse, requestBody } from "./helpers.js";

test("批量编辑在结构变化后重建索引，失败批次保留原始文件", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "elementor-index-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tree = [{ id: "root", elType: "container", settings: {}, elements: [
    { id: "child", elType: "container", settings: {}, elements: [] }
  ] }];
  const mock = mockClient(() => jsonResponse({ meta: { _elementor_data: JSON.stringify(tree) } }));
  const file = await pullElementorPage(mock.client, { postId: 1, outputFile: join(directory, "page.json") }, { siteUrl: "https://example.test" });
  const edited = await editElementorPage({ dataFile: file.file_path, expectedFileSha256: file.file_sha256, operations: [
    { op: "update_settings", elementId: "child", settings: { title: "旧对象" } },
    { op: "replace_element", elementId: "child", element: { id: "child", elType: "container", settings: {}, elements: [] } },
    { op: "update_settings", elementId: "child", settings: { title: "新对象" } },
    { op: "move_element", elementId: "child" },
    { op: "update_settings", elementId: "child", settings: { moved: true } },
    { op: "insert_child", parentElementId: "child", element: { id: "new", elType: "container", settings: {}, elements: [] } },
    { op: "update_settings", elementId: "new", settings: { added: true } }
  ] });
  const saved = JSON.parse(await readFile(file.file_path, "utf8"));
  assert.equal(saved.data[1].settings.title, "新对象");
  assert.equal(saved.data[1].settings.moved, true);
  assert.equal(saved.data[1].elements[0].settings.added, true);
  const before = await readFile(file.file_path, "utf8");
  await assert.rejects(editElementorPage({ dataFile: file.file_path, expectedFileSha256: edited.file_sha256_after, operations: [
    { op: "update_settings", elementId: "new", settings: { changed: true } },
    { op: "remove_element", elementId: "new" },
    { op: "update_settings", elementId: "new", settings: { missing: true } }
  ] }), /not found/);
  assert.equal(await readFile(file.file_path, "utf8"), before);
});

test("inspect 分页和所有查询分支均遵守输出预算", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "elementor-output-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tree = Array.from({ length: 120 }, (_, index) => ({ id: `node${index}`, elType: "container", settings: { text: "中".repeat(500) }, elements: [] }));
  const mock = mockClient(() => jsonResponse({ meta: { _elementor_data: JSON.stringify(tree) } }));
  const file = await pullElementorPage(mock.client, { postId: 1, outputFile: join(directory, "page.json") }, { siteUrl: "https://example.test" });
  const ids: string[] = [];
  let offset = 0;
  do {
    const result = await inspectElementorPage({ dataFile: file.file_path, searchText: "中", offset });
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 65536);
    ids.push(...result.matches!.map((match) => match.element_id));
    offset = result.next_offset ?? -1;
  } while (offset >= 0);
  assert.equal(new Set(ids).size, 120);
  assert.equal(ids.length, 120);
  await assert.rejects(inspectElementorPage({ dataFile: file.file_path, jsonPointer: "/data" }), /64 KiB/);
  await assert.rejects(inspectElementorPage({ dataFile: file.file_path, jsonPointer: "" }), /non-blank/);
  await assert.rejects(inspectElementorPage({ dataFile: file.file_path, limit: 201 }), /between 1 and 200/);
  await editElementorPage({ dataFile: file.file_path, expectedFileSha256: file.file_sha256,
    operations: [{ op: "update_settings", elementId: "node0", settings: { text: "中".repeat(30000) } }] });
  for (const selection of [{ elementId: "node0", includeSubtree: true }, { elementId: "node0", limit: 1 }, { jsonPointer: "/data/0/settings/text" }]) {
    await assert.rejects(inspectElementorPage({ dataFile: file.file_path, ...selection }), /64 KiB/);
  }
});

test("语义错误阻止本地写入，嵌套及扩展组件明确标记部分验证", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "elementor-semantics-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = { id: "12345678", elType: "container", settings: {}, elements: [] };
  const mock = mockClient(() => jsonResponse({ meta: { _elementor_data: JSON.stringify([root]) } }));
  const file = await pullElementorPage(mock.client, { postId: 1, outputFile: join(directory, "page.json") }, { siteUrl: "https://example.test" });
  const original = await readFile(file.file_path, "utf8");
  for (const element of [
    { ...root, id: "bad", elType: "widgte" },
    { ...root, id: "bad", elType: "widget" },
    { ...root, id: "bad", elType: "widget", widgetType: "heading", elements: [{ ...root, id: "child", settings: {}, elements: [] }] }
  ]) {
    await assert.rejects(editElementorPage({ dataFile: file.file_path, expectedFileSha256: file.file_sha256,
      operations: [{ op: "insert_child", element }] }), /elType|widgetType|cannot contain/);
    assert.equal(await readFile(file.file_path, "utf8"), original);
  }
  const result = await editElementorPage({ dataFile: file.file_path, expectedFileSha256: file.file_sha256,
    operations: [{ op: "insert_child", element: { ...root, id: "1234567", elType: "widget", widgetType: "nested-tabs", elements: [{ ...root, id: "child", settings: {}, elements: [] }] } },
      { op: "update_settings", elementId: root.id, settings: { extension_control: "value" } }] });
  assert.equal(result.validation.status, "partial");
  assert.equal(result.validation.settings_schema_verified, false);
});

test("Elementor 深层数据在紧凑大小上限内可完成拉取、编辑及推送", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "elementor-size-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let tree: ElementorElement[] = [];
  for (let branch = 0; branch < 100; branch++) {
    let children: ElementorElement[] = [];
    for (let depth = 0; depth < 60; depth++) {
      children = [{ id: `b${branch}d${depth}`, elType: "container", settings: {}, elements: children }];
    }
    tree.push(children[0]);
  }
  const options = { siteUrl: "https://example.test", maxDataBytes: 1024 * 1024 };
  assert.ok(Buffer.byteLength(JSON.stringify(tree, null, 2)) > 3 * 1024 * 1024);
  const mock = mockClient((request) => {
    if (request.init.method === "DELETE") return jsonResponse({ success: true });
    if (request.init.method === "POST") {
      assert.match(request.url.pathname, /wp\/v2\/pages\/1$/);
      assert.equal(requestBody(request).expected_data, undefined);
      tree = JSON.parse((requestBody(request).meta as Record<string, string>)._elementor_data);
    }
    return jsonResponse({ id: 1, meta: { _elementor_data: JSON.stringify(tree) } });
  });
  const pulled = await pullElementorPage(mock.client, { postId: 1, outputFile: join(directory, "page.json") }, options);
  assert.ok(pulled.file_bytes < options.maxDataBytes);
  await inspectElementorPage({ dataFile: pulled.file_path }, options);
  await editElementorPage({ dataFile: pulled.file_path, expectedFileSha256: pulled.file_sha256,
    operations: [{ op: "update_settings", elementId: "b0d59", settings: { title: "修改" } }] }, options);
  await inspectElementorPage({ dataFile: pulled.file_path }, options);
  const pushed = await pushElementorPage(mock.client, { dataFile: pulled.file_path }, options);
  assert.equal(pushed.pushed, true);
  await inspectElementorPage({ dataFile: pulled.file_path }, options);
});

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
      return jsonResponse({ id: 1, meta: { _elementor_data: original } });
    });
    const options = { siteUrl: "https://example.test" };
    const pulled = await pullElementorPage(mock.client, { postId: 1, postType: "elementor_library", outputFile: join(directory, "page.json") }, options);
    await editElementorPage({ dataFile: pulled.file_path, expectedFileSha256: pulled.file_sha256,
      operations: [{ op: "update_settings", elementId: "abc", settings: { title: "本地修改" } }] }, options);
    const before = await readFile(pulled.file_path, "utf8");
    await assert.rejects(pushElementorPage(mock.client, { dataFile: pulled.file_path }, options), /Conflict/);
    assert.equal(await readFile(pulled.file_path, "utf8"), before);
    assert.deepEqual(mock.requests.map((request) => request.init.method), ["GET", "GET", "POST"]);
  });
}
