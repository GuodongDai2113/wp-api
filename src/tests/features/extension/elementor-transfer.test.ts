import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pullElementorPage, pushElementorPage } from "../../../features/extension/elementor/service.js";
import { parseElementorData } from "../../../features/extension/elementor/document.js";
import { toToolResult } from "../../../mcp/result-presenter.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

test("未启用和未开放编辑模式明确区分，拉取与上传都不会写远端", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "elementor-preflight-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "elementor-page"));
  await writeFile(join(directory, "elementor-page", "data.json"), "[]");
  const options = { projectDirectory: directory, siteUrl: "https://example.test" };
  for (const [meta, message] of [
    [{ _elementor_data: "" }, /not exposed/],
    [{ _elementor_data: "", _elementor_edit_mode: "" }, /not enabled/]
  ] as const) {
    const mock = mockClient(() => jsonResponse({ id: 1, meta }));
    await assert.rejects(pullElementorPage(mock.client, { postId: 1, format: "data" }, options), message);
    await assert.rejects(pushElementorPage(mock.client, { postId: 1, file: "data.json" }, options), message);
    assert.ok(mock.requests.every((request) => request.init.method === "GET"));
  }
  for (const value of [null, false, 123, {}]) assert.throws(() => parseElementorData(value), /JSON string or array/);
});

for (const scenario of ["complete", "unchanged", "cache", "verification", "read_failure", "write_unknown"] as const) {
  test(`Elementor 传输阶段 ${scenario} 保留实际写入状态与输入文件`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "elementor-stage-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, "elementor-page"));
    const content = [{ id: "atomic", elType: "e-accordion", settings: {}, elements: [], custom: { preserved: true } }];
    const template = { version: "0.4", title: "Atomic", type: "page", page_settings: [], content };
    const file = join(directory, "elementor-page", "template.json");
    const original = JSON.stringify(template);
    await writeFile(file, original);
    let posted = false;
    let entity = { id: 1, title: { raw: "Atomic" }, meta: {
      _elementor_edit_mode: "builder", _elementor_template_type: "wp-page",
      _elementor_page_settings: {}, _elementor_data: JSON.stringify(scenario === "unchanged" ? content : [])
    } };
    const mock = mockClient((request) => {
      if (request.init.method === "POST") {
        posted = true;
        const body = requestBody(request);
        assert.deepEqual((body.meta as Record<string, unknown>)._elementor_page_settings, {});
        assert.match(request.url.pathname, /wp\/v2\/pages\/1$/);
        if (scenario === "write_unknown") throw new Error("Connection lost");
        entity = { ...entity, meta: { ...entity.meta, ...body.meta as typeof entity.meta } };
        if (scenario === "verification") entity.meta._elementor_edit_mode = "";
        return jsonResponse({ id: 1, elementor_saved: true, conditions_saved: false, conditions_cache_regenerated: false });
      }
      if (request.init.method === "DELETE") return jsonResponse({ success: scenario !== "cache" });
      if (posted && scenario === "read_failure") return jsonResponse({ message: "Unavailable" }, 503);
      return jsonResponse(entity);
    });
    const options = { projectDirectory: directory, siteUrl: "https://example.test" };
    const result = await pushElementorPage(mock.client, { postId: 1, file }, options);
    assert.equal(result.stage, scenario === "read_failure" ? "verification" : scenario === "unchanged" ? "complete" : scenario);
    assert.equal(result.remote_updated, ["verification", "read_failure", "write_unknown"].includes(scenario) ? null : true);
    const delivered = await toToolResult("wp_elementor_push", result, {});
    assert.equal("isError" in delivered ? delivered.isError : undefined, ["complete", "unchanged"].includes(scenario) ? undefined : true);
    assert.equal(await readFile(file, "utf8"), original);
    assert.equal(mock.requests.filter((request) => request.init.method === "POST").length, 1);
    assert.equal(mock.requests.filter((request) => request.init.method === "DELETE").length, ["complete", "unchanged", "cache"].includes(scenario) ? 1 : 0);
    if (scenario === "complete") {
      const pulled = await pullElementorPage(mock.client, { postId: 1, format: "data", filename: "atomic.json" }, options);
      assert.deepEqual(JSON.parse(await readFile(pulled.file, "utf8")), content);
    }
  });
}
