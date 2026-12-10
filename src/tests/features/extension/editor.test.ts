import assert from "node:assert/strict";
import test from "node:test";
import { queryWpSchema, type SchemaDefinition } from "../../../features/base/schema/service.js";
import { registerEditorSchema } from "../../../features/extension/editor/index.js";
import { updateResource } from "../../../features/base/resources/service.js";
import { updateSettings } from "../../../features/base/settings/service.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

/** 读取完整结构并提取可写元数据定义。 */
function metaFor(name: string): Record<string, unknown> {
  const schema = queryWpSchema({ schema: name, section: "full" }) as SchemaDefinition;
  return (schema.writeShape.data as Record<string, unknown>).meta as Record<string, unknown>;
}

test("Editor 默认对象使用 Custom Code 新字段，保留产品字段并说明权限及字节限制", () => {
  for (const name of ["post", "page", "product", "product-category"]) {
    const meta = metaFor(name);
    assert.match(String(meta.custom_code_html), /524288/);
    assert.match(String(meta.custom_code_css), /262144/);
    assert.match(String(meta.custom_code_js), /conditional/);
    const schema = JSON.stringify(queryWpSchema({ schema: name, section: "full" }));
    assert.doesNotMatch(schema, /custom_layout_/);
    assert.match(schema, /unfiltered_html/);
    assert.match(schema, /OPTIONS/);
  }
  assert.ok(metaFor("product")._product_sku);
  assert.equal(typeof metaFor("category"), "string");
});

test("Editor 可按站点范围注入且关闭 JavaScript，不污染基础模式", () => {
  try {
    registerEditorSchema({ schemas: ["category"], javascriptEnabled: false });
    assert.ok(metaFor("category").custom_code_html);
    assert.equal(metaFor("category").custom_code_js, undefined);
    assert.equal(typeof metaFor("page"), "string");
  } finally {
    registerEditorSchema();
  }
  assert.ok(metaFor("page").custom_code_js);
});

test("新版代码字段和全局设置通过原生 CRUD 发送，不改写源码", async () => {
  const mock = mockClient(() => jsonResponse({ id: 7 }));
  const meta = { custom_code_enabled: "1", custom_code_html: '<svg><use href="#icon"/></svg>', custom_code_css: ".hero { color: red; }", custom_code_js: 'console.log("中文");' };
  await updateResource(mock.client, { target: { type: "post", resource: "pages" }, id: 7, data: { meta } });
  assert.deepEqual(requestBody(mock.requests[0]).meta, meta);
  assert.equal(mock.requests[0].url.pathname, "/site/wp-json/wp/v2/pages/7");
  const data = { custom_code_settings: { post_types: ["page"], taxonomies: [], custom_code_js_enabled: 0 } };
  await updateSettings(mock.client, { data });
  assert.deepEqual(requestBody(mock.requests[1]), data);
  assert.match(JSON.stringify(queryWpSchema({ schema: "settings", section: "full" })), /custom_code_global_js/);
});
