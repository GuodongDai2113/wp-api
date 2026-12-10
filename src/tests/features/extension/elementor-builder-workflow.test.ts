import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createElementorPage, pullElementorPage, pushElementorPage } from "../../../features/extension/elementor/service.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

for (const agents of [false, true]) {
  test(`Builder 文件到空页面及页眉的完整工作流，agents=${agents}`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "builder-workflow-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const base = agents ? join(directory, ".agents") : directory;
    await mkdir(join(base, "elementor-page"), { recursive: true });
    const options = { siteUrl: "https://example.test", projectDirectory: directory };
    for (const postType of ["page", "elementor_library"] as const) {
      let entity: Record<string, unknown> = {};
      const mock = mockClient((request) => {
        if (request.url.pathname.includes("templates-conditions")) {
          assert.equal(String(request.init.body), "");
          (entity.meta as Record<string, unknown>)._elementor_conditions = [];
          return jsonResponse(true);
        }
        if (request.init.method === "DELETE") return jsonResponse({ success: true });
        if (request.init.method === "POST") {
          const body = requestBody(request);
          const previousMeta = entity.meta as Record<string, unknown> ?? {};
          entity = { ...entity, ...body, id: 12, title: { raw: body.title ?? (entity.title as { raw?: string })?.raw },
            meta: { ...previousMeta, ...body.meta as Record<string, unknown> } };
          return jsonResponse({ id: 12, elementor_saved: true, conditions_saved: true, conditions_cache_regenerated: true });
        }
        return jsonResponse(entity);
      });
      const library = postType === "elementor_library";
      const created = await createElementorPage(mock.client, { title: "目标文档", postType,
        ...(library ? { templateType: "header", conditions: ["include/general"] } : {}) }, options);
      assert.equal(created.stage, "complete");
      assert.equal(created.post_id, 12);
      assert.equal(entity.status, "draft");
      assert.ok(mock.requests[0].url.pathname.endsWith(library ? "/elementor_library" : "/pages"));
      const file = join(base, "elementor-page", `${postType}.json`);
      await writeFile(file, JSON.stringify({ title: "Builder 内容", type: "page", version: "0.4", page_settings: [],
        content: [{ id: "root", elType: "container", settings: {}, elements: [] }] }));
      const pushed = await pushElementorPage(mock.client, { postId: 12, postType, file }, options);
      assert.equal(pushed.stage, "complete");
      assert.equal((entity.meta as Record<string, unknown>)._elementor_template_type, library ? "header" : "wp-page");
      assert.equal(dirname(pushed.log_file!), join(base, "elementor-log"));
      const log = JSON.parse(await readFile(pushed.log_file!, "utf8"));
      assert.equal(log.operation, "push");
      assert.equal(log.result.post_id, 12);
      assert.equal(JSON.stringify(log).includes('"elements"'), false);
      if (library) {
        const cleared = await pushElementorPage(mock.client, { postId: 12, postType, file, templateType: "footer", conditions: [] }, options);
        assert.equal(cleared.stage, "complete");
        assert.deepEqual((entity.meta as Record<string, unknown>)._elementor_conditions, []);
        assert.equal((entity.meta as Record<string, unknown>)._elementor_template_type, "footer");
      }
      const pulled = await pullElementorPage(mock.client, { postId: 12, postType, filename: `${postType}-pulled.json` }, options);
      assert.equal(dirname(pulled.file), await realpath(join(base, "elementor-page")));
      assert.equal(dirname(pulled.log_file!), join(base, "elementor-log"));
    }
    assert.ok((await readdir(join(base, "elementor-log"))).length >= 6);
  });
}

test("创建参数错误不发请求，结果未知不自动重试，回读失败保留创建 ID", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "builder-create-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { siteUrl: "https://example.test", projectDirectory: directory };
  const invalid = mockClient(() => { throw new Error("不应请求"); });
  await assert.rejects(createElementorPage(invalid.client, { title: "x", postType: "elementor_library" }, options), /templateType/);
  await assert.rejects(createElementorPage(invalid.client, { title: "x", templateType: "header" }, options), /elementor_library/);
  assert.equal(invalid.requests.length, 0);
  const unknown = mockClient(() => { throw new Error("Connection lost"); });
  const outcome = await createElementorPage(unknown.client, { title: "x" }, options);
  assert.equal(outcome.stage, "write_unknown");
  assert.equal(unknown.requests.length, 1);
  const failed = mockClient((request) => request.init.method === "POST" ? jsonResponse({ id: 33 }) : jsonResponse({ id: 33, meta: {} }));
  const partial = await createElementorPage(failed.client, { title: "x" }, options);
  assert.equal(partial.stage, "verification");
  assert.equal(partial.post_id, 33);
  assert.equal(partial.created, true);
});

test("日志写入失败保留已确认的创建结果", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "builder-log-error-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "elementor-log"), "占用日志目录");
  const mock = mockClient((request) => request.init.method === "POST" ? jsonResponse({ id: 1 }) : jsonResponse({ id: 1, status: "draft", title: { raw: "x" },
    meta: { _elementor_data: "[]", _elementor_edit_mode: "builder", _elementor_template_type: "wp-page", _elementor_page_settings: {} } }));
  const result = await createElementorPage(mock.client, { title: "x" }, { siteUrl: "https://example.test", projectDirectory: directory });
  assert.equal(result.stage, "complete");
  assert.ok(result.log_error);
  assert.equal(result.post_id, 1);
});
