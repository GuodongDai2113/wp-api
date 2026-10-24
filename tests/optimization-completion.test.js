import test from "node:test";
import assert from "node:assert/strict";
import { getMenu } from "../build/mcp/tools/menus.js";
import { listInquiries, updateInquirySettings, getInquirySettings } from "../build/mcp/tools/inquiry.js";
import { uploadMedia, updateMediaAlt } from "../build/mcp/tools/media.js";
import { manageLink } from "../build/mcp/tools/link.js";
import { MetadataCache } from "../build/mcp/metadata-cache.js";
import { getApiRoute } from "../build/mcp/tools/api-route.js";
import { createWpApiMcpServer } from "../build/mcp/server.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

/** 按项读取拒绝错误归属，摘要保留类型和层级，完整读取保留编辑字段。 */
test("menu item selection checks membership and preserves full editing values", async () => {
  const item = { id: 7, menus: [12], parent: 3, type: "custom", object: "custom", object_id: 7, status: "publish", classes: ["a"], meta: { x: 1 } };
  const client = {
    /** 按请求返回菜单或菜单项实体。 */
    async get(route) { return route === "menus" ? { id: 12 } : item; }
  };
  assert.deepEqual((await getMenu(client, { id: 12, itemId: 7 })).items, [item]);
  const summary = (await getMenu(client, { id: 12, itemId: 7, detail: "summary" })).items[0];
  assert.equal(summary.parent, 3); assert.equal(summary.status, "publish"); assert.equal(summary.meta, undefined);
  await assert.rejects(() => getMenu(client, { id: 13, itemId: 7 }), /belong/);
  await assert.rejects(() => getMenu({}, { id: 12, itemId: 7, page: 1 }), /combined/);
});

/** 询盘摘要不更改外层分页，设置结果不能泄漏 token/密码或回显未核实的输入值。 */
test("inquiry summaries preserve pagination and redact upstream secrets", async () => {
  const envelope = { total: 1, total_pages: 1, current_page: 1, per_page: 20, data: [{ id: 1, is_read: false, content: { email: "private" }, country: "CN" }] };
  const client = {
    /** 返回真实接口形状和故意包含秘密的设置样本。 */
    async requestApiPath(path) {
      return { data: path.endsWith("inquiries") ? envelope : { recipient_email: "actual", ipinfo_token: "secret", smtp: { password: "secret", password_set: true, host: "actual-host" } } };
    }
  };
  const summary = await listInquiries(client, { detail: "summary" });
  assert.equal(summary.total_pages, 1); assert.equal(summary.data[0].content, undefined); assert.equal(summary.data[0].is_read, false);
  assert.deepEqual(await listInquiries(client, { detail: "full" }), envelope);
  const settings = await updateInquirySettings(client, { detail: "summary", recipientEmail: "input", ipinfoToken: "input-secret", smtp: { password: "input-secret" } });
  assert.deepEqual(settings, { recipient_email: "actual", ipinfo_token_set: true, smtp: { password_set: true } });
  assert.equal(JSON.stringify(await getInquirySettings(client)).includes("secret"), false);
});

/** 媒体摘要只读取上游值，不能用提交 alt 补造成功证据。 */
test("media summaries use returned evidence and link windows preserve original indices", async () => {
  const client = {
    /** 上传测试不执行实际文件 I/O。 */
    async uploadMediaFromFile() { return { id: 2, source_url: "/actual", irrelevant: "x".repeat(1000) }; },
    /** 模拟上游清空 alt，核对返回不是输入值。 */
    async update() { return { id: 2, alt_text: "", irrelevant: "x" }; },
    /** 返回重复链接，用于验证过滤后分页及原始位置。 */
    async get() { return { content: { raw: '<a href="/a">A</a><a href="/b">B</a><a href="/a">A</a>' } }; }
  };
  assert.deepEqual(await uploadMedia(client, { filePath: "unused.png", detail: "summary" }), { id: 2, source_url: "/actual" });
  assert.deepEqual(await updateMediaAlt(client, { mediaId: 2, altText: "input", detail: "summary" }), { id: 2, alt_text: "" });
  const links = await manageLink(client, { resource: "posts", id: 1, action: "list", href: "/a", limit: 1 });
  assert.equal(links.total, 2); assert.equal(links.nextOffset, 1);
  const next = await manageLink(client, { resource: "posts", id: 1, action: "list", href: "/a", offset: 1, limit: 1 });
  assert.equal(next.nextOffset, null); assert.equal(next.links[0].index, 2);
});

/** 公共缓存合并请求、隔离键并克隆值，失败和超预算结果不缓存；刷新不能被旧请求覆盖。 */
test("metadata cache handles coalescing refresh races failure TTL and budgets", async () => {
  const cache = new MetadataCache(10, 100);
  let count = 0;
  /** 返回递增数据以识别实际请求次数。 */
  const load = async () => ({ count: ++count });
  const [a, b] = await Promise.all([cache.get("a", load), cache.get("a", load)]);
  assert.equal(count, 1); a.count = 99; assert.equal(b.count, 1);
  await cache.get("b", load); assert.equal(count, 2);
  await new Promise((resolve) => setTimeout(resolve, 15));
  await cache.get("a", load); assert.equal(count, 3);
  await cache.get("a", load, true); assert.equal(count, 4);
  await assert.rejects(() => cache.get("error", async () => { throw new Error("failed"); }));
  assert.deepEqual(await cache.get("error", load), { count: 5 });
  let finish;
  const pending = cache.get("race", () => new Promise((resolve) => { finish = resolve; }));
  await Promise.resolve();
  await cache.get("race", async () => "new", true); finish("old"); await pending;
  assert.equal(await cache.get("race", async () => "wrong"), "new");
  await cache.get("big", async () => "x".repeat(101));
  assert.equal(await cache.get("big", async () => "fresh"), "fresh");
});

/** Catalog 嵌套重复组选择保留子字段枚举以及祖先 required/minItems 约束。 */
test("nested REST definitions retain child and ancestor constraints", async () => {
  const client = {
    /** 提供具有重复组和枚举的真实 JSON schema 形状。 */
    async requestApiPath() { return { data: { schema: { properties: { meta: { type: "object", required: ["groups"], properties: {
      groups: { type: "array", minItems: 0, items: { type: "object", required: ["kind"], properties: { kind: { type: "string", enum: ["a", "b", ""] } } } }
    } } } } } }; }
  };
  const result = await getApiRoute(client, { domain: "example.test", apiPath: "wp/v2/product", section: "fields", names: ["meta"], detail: "full", propertyPath: ["groups", "kind"] });
  assert.deepEqual(result.schema.items[0].definition.enum, ["a", "b", ""]);
  assert.equal(result.schema.items[0].ancestors[1].minItems, 0);
  assert.deepEqual(result.schema.items[0].ancestors[2].required, ["kind"]);
});

/** 真实协议验证工具组缩减、单份输出和有界错误；不将此测试视为目标宿主可见性验证。 */
test("tool profiles reduce discovery and output modes survive protocol validation", async (t) => {
  const sizes = [];
  for (const context of [{}, { toolGroups: ["resources"] }, { outputMode: "text" }, { outputMode: "structured" }]) {
    const server = createWpApiMcpServer({ ...context,
      /** 模拟读取失败来验证错误截断而不产生真实写入。 */
      resolveClientImpl: async () => { throw new Error(`<html>${"x".repeat(4000)}</html>`); }
    });
    const client = new Client({ name: "profile-test", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await server.connect(right); await client.connect(left);
    t.after(async () => { await client.close(); await server.close(); });
    const tools = await client.listTools(); sizes.push(Buffer.byteLength(JSON.stringify(tools)));
    const result = await client.callTool({ name: "wp_structure_get", arguments: { structure: "post", section: "overview" } });
    if (context.outputMode === "text") { assert.equal(result.structuredContent, undefined); assert.equal(JSON.parse(result.content[0].text).name, "post"); }
    else assert.equal(result.structuredContent.result.name, "post");
    const error = await client.callTool({ name: "wp_resource_get", arguments: { client: "test", target: { type: "post", resource: "posts" }, id: 1 } });
    assert.equal(error.isError, true); assert.ok(error.content[0].text.length < 1200); assert.equal(error.content[0].text.includes("<html>"), false);
  }
  assert.ok(sizes[1] < sizes[0] * 0.6);
  assert.throws(() => createWpApiMcpServer({ toolGroups: ["invalid"] }), /toolGroups/);
  assert.throws(() => createWpApiMcpServer({ metadataTtlMs: -1 }), /cache/);
});
