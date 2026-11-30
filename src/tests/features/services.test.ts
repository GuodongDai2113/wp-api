import test from "node:test";
import assert from "node:assert/strict";
import { createResource, getResource, listResource, countResource, deleteResource } from "../../features/resources/service.js";
import { queryResourceSeo, updateResourceSeo } from "../../features/seo/service.js";
import { listMenus, deleteMenuItem } from "../../features/menus/service.js";
import { listInquiries, getInquiry } from "../../features/inquiries/service.js";
import { listPackages, activatePackage } from "../../features/packages/service.js";
import { updateMedia } from "../../features/media/service.js";
import { getApiRoute } from "../../features/rest-api/service.js";
import { MetadataCache } from "../../features/rest-api/cache/metadata-cache.js";
import { createWordPressConnection, normalizeConnectionSiteUrl } from "../../connections/registry.js";
import { WordPressError } from "../../core/index.js";
import { toolError } from "../../mcp/support/tool-error.js";
import { executeWpApiTool } from "../../mcp/router.js";
import { mockClient, jsonResponse, requestBody } from "./helpers.js";

/** 原生文章资源目标。 */
const target = { type: "post", resource: "posts" } as const;

test("资源请求显式包含 namespace，保留分页、编辑上下文与计数", async () => {
  const { client, requests } = mockClient(() => jsonResponse([{ id: 9 }], 200, [21, 3]));
  const result = await listResource(client, { target, page: 2, perPage: 10, include: [9, 10] });
  assert.deepEqual(result, { items: [{ id: 9 }], pagination: { total: 21, totalPages: 3 } });
  assert.equal(requests[0].url.pathname, "/site/wp-json/wp/v2/posts");
  assert.equal(requests[0].url.searchParams.get("page"), "2");
  assert.equal(requests[0].url.searchParams.get("include"), "9,10");
  assert.deepEqual(await countResource(client, { target, perPage: 10 }), { target, total: 21, totalPages: 3, perPage: 10 });
  await getResource(client, { target, id: 9, context: "edit" });
  assert.equal(requests[2].url.searchParams.get("context"), "edit");
});

test("分页资源缺失响应头时明确报错，插件完整集合仍可统计", async () => {
  const { client } = mockClient(() => jsonResponse([{ id: 1 }]));
  await assert.rejects(listResource(client, { target }), /pagination headers/);
  assert.deepEqual((await listPackages(client, { packageType: "plugin" })).pagination, { total: 1, totalPages: 1 });
});

test("创建和删除保留正文、显式清空值与 force，写入失败不重试", async () => {
  const { client, requests } = mockClient(() => jsonResponse({ id: 7, status: "draft" }));
  await createResource(client, { target, data: { title: "标题", featuredMedia: 0, categories: [], meta: { custom: false } }, detail: "full" });
  assert.equal(requests[0].init.method, "POST");
  assert.deepEqual(requestBody(requests[0]).meta, { custom: false });
  assert.equal(requestBody(requests[0]).featured_media, 0);
  assert.deepEqual(requestBody(requests[0]).categories, []);
  await deleteResource(client, { target, id: 7, force: true });
  assert.equal(requests[1].init.method, "DELETE");
  assert.equal(requests[1].url.searchParams.get("force"), "true");
  const failed = mockClient(() => jsonResponse({ code: "upstream_down", message: "Unavailable" }, 503));
  await assert.rejects(createResource(failed.client, { target, data: { title: "标题" } }));
  assert.equal(failed.requests.length, 1);
});

test("SEO 使用 meta 字段并解包实体", async () => {
  const { client, requests } = mockClient(() => jsonResponse({ id: 3, meta: { rank_math_title: "SEO" } }));
  const read = await queryResourceSeo(client, { operation: "get", resource: "posts", id: 3 });
  assert.equal("rank_math_title" in read && read.rank_math_title, "SEO");
  await updateResourceSeo(client, { resource: "posts", id: 3, title: "", description: "说明" });
  assert.deepEqual(requestBody(requests[1]).meta, { rank_math_title: "", rank_math_description: "说明" });
});

test("菜单列表和位置分别解包，菜单项删除保留 force=false", async () => {
  const { client, requests } = mockClient(({ url }) => url.pathname.endsWith("menu-locations")
    ? jsonResponse({ primary: { name: "主菜单" } }) : jsonResponse([{ id: 1 }], 200, [1, 1]));
  const result = await listMenus(client, { includeLocations: true });
  assert.deepEqual(result.locations, { primary: { name: "主菜单" } });
  await deleteMenuItem(client, { id: 2, force: false });
  assert.equal(requests[2].url.searchParams.get("force"), "false");
});

test("询价保留插件 namespace 与响应包装", async () => {
  const payload = { data: [{ id: 1, country: "CN", content: "正文" }], total: 1 };
  const { client, requests } = mockClient(() => jsonResponse(payload));
  assert.deepEqual(await listInquiries(client, { page: 2, search: "test" }), { data: [{ id: 1, country: "CN" }], total: 1 });
  assert.equal(requests[0].url.pathname, "/site/wp-json/jelly-inquiry/v1/inquiries");
  assert.deepEqual(await listInquiries(client, { page: 2, search: "test", detail: "full" }), payload);
  await getInquiry(client, { id: 1 });
  assert.equal(requests[2].url.pathname, "/site/wp-json/jelly-inquiry/v1/inquiries/1");
});

test("附件替代文本允许清空，媒体分类通过通用资源分页", async () => {
  const { client, requests } = mockClient((_, index) => index === 0 ? jsonResponse({ id: 4, alt_text: "" }) : jsonResponse([], 200, [0, 0]));
  assert.deepEqual(await updateMedia(client, { mediaId: 4, data: { altText: "" } }), { id: 4, alt_text: "" });
  assert.deepEqual(requestBody(requests[0]), { alt_text: "" });
  const mediaCategories = { type: "taxonomy", resource: "media-categories" } as const;
  const categoryResult = await listResource(client, { target: mediaCategories, parent: 0, hideEmpty: false });
  assert.ok("items" in categoryResult);
  assert.deepEqual(categoryResult.items, []);
  assert.equal(requests[1].url.pathname, "/site/wp-json/wp/v2/media_category");
  assert.equal(requests[1].url.searchParams.get("parent"), "0");
  assert.equal(requests[1].url.searchParams.get("hide_empty"), "false");
});

test("连接创建保留同源子目录覆盖和应用密码，拒绝跨源与查询串", async () => {
  const mock = mockClient(() => jsonResponse({ id: 1 }));
  const stored = { name: "demo", siteUrl: "https://example.test/old/", username: "admin", appPassword: "app-secret", chufanPassword: "sign-secret" };
  const connection = createWordPressConnection(stored, "https://example.test/new/", { fetchImpl: mock.fetchImplementation });
  await getResource(connection.client, { target, id: 1 });
  assert.equal(connection.siteUrl, "https://example.test/new");
  assert.equal(connection.chufanPassword, "sign-secret");
  assert.equal(mock.requests[0].url.pathname, "/new/wp-json/wp/v2/posts/1");
  assert.equal(new Headers(mock.requests[0].init.headers).get("Authorization"), `Basic ${Buffer.from("admin:app-secret").toString("base64")}`);
  assert.throws(() => createWordPressConnection(stored, "https://other.test/"), /same origin/);
  assert.throws(() => normalizeConnectionSiteUrl("https://example.test/?x=1"), /query string/);
});

test("公开 REST 元数据不带认证，缓存保留 data，根 GET 与 OPTIONS 路径正确", async () => {
  const mock = mockClient(() => jsonResponse({ namespaces: ["wp/v2"], routes: {} }));
  const connection = createWordPressConnection({ name: "demo", siteUrl: "https://example.test", username: "admin", appPassword: "secret", chufanPassword: "" }, undefined, { fetchImpl: mock.fetchImplementation });
  const cache = new MetadataCache();
  const input = { domain: "example.test", detail: "full" } as const;
  const first = await getApiRoute(connection.client, input, cache);
  assert.deepEqual(await getApiRoute(connection.client, input, cache), first);
  assert.equal(mock.requests.length, 1);
  assert.equal(new Headers(mock.requests[0].init.headers).get("Authorization"), null);
  await getApiRoute(connection.client, { ...input, apiPath: "wp/v2/posts" });
  assert.equal(mock.requests[1].init.method, "OPTIONS");
  assert.equal(mock.requests[0].url.pathname, "/wp-json/");
});

test("MCP 公开路由使用新版构造配置，认证业务路由接收完整连接", async () => {
  const mock = mockClient(() => jsonResponse({ namespaces: [], routes: {} }));
  await executeWpApiTool("wp_api_route", { domain: "example.test", detail: "full" }, { fetchImpl: mock.fetchImplementation });
  assert.equal(new Headers(mock.requests[0].init.headers).get("Authorization"), null);
  const entity = mockClient(() => jsonResponse({ id: 8 }));
  assert.deepEqual(await executeWpApiTool("wp_resource_query", { operation: "get", target, id: 8, client: "demo" }, {
    resolveConnectionImpl: async () => ({ client: entity.client, siteUrl: "https://example.test/site", chufanPassword: "" })
  }), { id: 8 });
});

test("WordPress 错误码通过工具错误保留，普通插件激活无需 Chufan", async () => {
  assert.equal(toolError(new WordPressError("无权限", { status: 403, wordpressCode: "rest_forbidden" })).code, "rest_forbidden");
  const { client, requests } = mockClient(() => jsonResponse({ plugin: "demo/demo", status: "active" }));
  await activatePackage(client, { packageType: "plugin", package: "demo/demo" });
  assert.equal(requests[0].init.method, "PUT");
  assert.equal(requests[0].url.pathname, "/site/wp-json/wp/v2/plugins/demo/demo");
});
