import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listInquiries, getInquiry } from "../../../features/extension/inquiries/service.js";
import { hasActiveChufan, assertChufanIsActive } from "../../../features/extension/packages/service.js";
import { createResource, updateResource, batchCreateResources, batchUpdateResources, listResource } from "../../../features/base/resources/service.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

/** 当前 Jelly Catalog 产品目标。 */
const products = { type: "post", resource: "products" } as const;
/** 当前 Jelly Catalog 产品分类目标。 */
const categories = { type: "taxonomy", resource: "product-categories" } as const;

test("新版询盘路由不存在时直接报告错误，不请求 Jelly Form", async () => {
  const mock = mockClient(() => jsonResponse({ code: "rest_no_route", message: "Not found" }, 404));
  await assert.rejects(listInquiries(mock.client, {}));
  await assert.rejects(getInquiry(mock.client, { id: 7 }));
  assert.deepEqual(mock.requests.map(({ url }) => url.pathname), [
    "/site/wp-json/jelly-inquiry/v1/inquiries", "/site/wp-json/jelly-inquiry/v1/inquiries/7"
  ]);
});

test("Chufan 只识别原生 REST 的激活标识，不接受旧别名与 slug", async () => {
  assert.equal(hasActiveChufan([{ plugin: "chufan/chufan", status: "active" }]), true);
  for (const candidate of [
    { plugin: "chufan", status: "active" },
    { plugin: "chufan/chufan.php", status: "active" },
    { slug: "chufan/chufan", status: "active" },
    { plugin: "chufan/chufan", status: "inactive" }, null
  ]) {
    assert.equal(hasActiveChufan([candidate]), false);
  }
  const mock = mockClient(() => jsonResponse([{ slug: "chufan/chufan", status: "active" }]));
  await assert.rejects(assertChufanIsActive(mock.client), /not installed and active/);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].url.searchParams.get("_fields"), "plugin,status");
});

test("Catalog 规范字段原样写入，其他资源的同名自定义字段不受影响", async () => {
  const mock = mockClient(() => jsonResponse({ id: 1 }));
  await createResource(mock.client, { target: products, data: { meta: { _product_sku: "", _jc_dynamic_color: "red" } } });
  await updateResource(mock.client, { target: categories, id: 1, data: { meta: { category_cta_title: "" } } });
  await createResource(mock.client, { target: { type: "post", resource: "posts" }, data: { meta: { product_sku: "custom" } } });
  assert.deepEqual(mock.requests.map((request) => requestBody(request).meta), [
    { _product_sku: "", _jc_dynamic_color: "red" }, { category_cta_title: "" }, { product_sku: "custom" }
  ]);
});

test("Catalog 旧字段在单条、metaFile 与批量写入之前拒绝且不产生请求", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-current-catalog-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const metaFile = join(directory, "meta.json");
  const jsonFile = join(directory, "batch.json");
  const mock = mockClient(() => { throw new Error("must not send"); });
  for (const [target, key] of [[products, "product_sku"], [categories, "category_cta_button_text"], [categories, "category_inherit_parent_content"]] as const) {
    const meta = { [key]: "legacy" };
    await assert.rejects(createResource(mock.client, { ...(target.type === "post" ? { target } : { target }), data: { meta } }), /Unsupported Jelly Catalog meta/);
    await writeFile(metaFile, JSON.stringify(meta));
    await assert.rejects(updateResource(mock.client, { ...(target.type === "post" ? { target } : { target }), id: 1, data: { metaFile } }), /Unsupported Jelly Catalog meta/);
    await writeFile(jsonFile, JSON.stringify([{ data: { slug: "valid" } }, { data: { meta } }]));
    await assert.rejects(batchCreateResources(mock.client, { ...(target.type === "post" ? { target } : { target }), jsonFile }), /Unsupported Jelly Catalog meta/);
    await writeFile(jsonFile, JSON.stringify([{ id: 1, data: { slug: "valid" } }, { id: 2, data: { meta } }]));
    await assert.rejects(batchUpdateResources(mock.client, { ...(target.type === "post" ? { target } : { target }), jsonFile }), /Unsupported Jelly Catalog meta/);
  }
  assert.equal(mock.requests.length, 0);
});

test("Catalog 导出排除旧字段且不回填旧值，规范字段可重新批量导入", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-catalog-export-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const target of [products, categories]) {
    const meta = target.resource === "products"
      ? { _product_sku: "", product_sku: "legacy", _jc_dynamic_color: "red" }
      : { category_cta_title: "", category_cta_button_text: "legacy", category_inherit_parent_content: "1", _jc_dynamic_color: "red" };
    const expected = target.resource === "products"
      ? { _product_sku: "", _jc_dynamic_color: "red" }
      : { category_cta_title: "", _jc_dynamic_color: "red" };
    const read = mockClient(() => jsonResponse([{ id: 7, meta }], 200, [1, 1]));
    const outputFile = join(directory, `${target.resource}.json`);
    await listResource(read.client, { target, outputFile, exportOnly: true });
    const exported = JSON.parse(await readFile(outputFile, "utf8"));
    assert.deepEqual(exported[0].data.meta, expected);
    const write = mockClient(() => jsonResponse({ responses: [{ status: 200, body: { id: 7 } }] }));
    await batchUpdateResources(write.client, { ...(target.type === "post" ? { target } : { target }), jsonFile: outputFile });
    const requests = requestBody(write.requests[0]).requests as Array<{ body: { meta: unknown } }>;
    assert.deepEqual(requests[0].body.meta, expected);
  }
});

