import test from "node:test";
import assert from "node:assert/strict";
import {
  createResource,
  getResource,
  listResource,
  countResource,
  deleteResource,
} from "../../../features/base/resources/service.js";
import { listMenus, deleteMenuItem } from "../../../features/base/menus/service.js";
import { listPackages } from "../../../features/base/packages/service.js";
import { updateMedia } from "../../../features/base/media/service.js";
import { getApiRoute } from "../../../features/base/router/service.js";
import { createWordPressClient, normalizeClientSiteUrl } from "../../../core/accounts/registry.js";
import { WordPressError } from "../../../core/index.js";
import { toolError } from "../../../mcp/support/tool-error.js";
import { executeWpApiTool } from "../../../mcp/index.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

/** 原生文章资源目标。 */
const target = { type: "post", resource: "posts" } as const;

test("Resource requests include the namespace and preserve pagination, edit context and counts", async () => {
  const { client, requests } = mockClient(() => jsonResponse([{ id: 9 }], 200, [21, 3]));
  const result = await listResource(client, { target, page: 2, perPage: 10, include: [9, 10] });
  assert.deepEqual(result, { items: [{ id: 9 }], pagination: { total: 21, totalPages: 3 } });
  assert.equal(requests[0].url.pathname, "/site/wp-json/wp/v2/posts");
  assert.equal(requests[0].url.searchParams.get("page"), "2");
  assert.equal(requests[0].url.searchParams.get("include"), "9,10");
  assert.deepEqual(await countResource(client, { target, perPage: 10 }), {
    target,
    total: 21,
    totalPages: 3,
    perPage: 10,
  });
  await getResource(client, { target, id: 9, context: "edit" });
  assert.equal(requests[2].url.searchParams.get("context"), "edit");
});

test("Missing pagination headers fail for resources while complete plugin lists remain countable", async () => {
  const { client } = mockClient(() => jsonResponse([{ id: 1 }]));
  await assert.rejects(listResource(client, { target }), /pagination headers/);
  assert.deepEqual((await listPackages(client, { packageType: "plugin" })).pagination, { total: 1, totalPages: 1 });
});

test("Create and delete preserve content, explicit empty values and force without retrying failed writes", async () => {
  const { client, requests } = mockClient(() => jsonResponse({ id: 7, status: "draft" }));
  await createResource(client, {
    target,
    data: { title: "Title", featuredMedia: 0, categories: [], meta: { custom: false } },
    detail: "full",
  });
  assert.equal(requests[0].init.method, "POST");
  assert.deepEqual(requestBody(requests[0]).meta, { custom: false });
  assert.equal(requestBody(requests[0]).featured_media, 0);
  assert.deepEqual(requestBody(requests[0]).categories, []);
  await deleteResource(client, { target, id: 7, force: true });
  assert.equal(requests[1].init.method, "DELETE");
  assert.equal(requests[1].url.searchParams.get("force"), "true");
  const failed = mockClient(() => jsonResponse({ code: "upstream_down", message: "Unavailable" }, 503));
  await assert.rejects(createResource(failed.client, { target, data: { title: "Title" } }));
  assert.equal(failed.requests.length, 1);
});

test("Menu lists and locations unwrap separately and item deletion preserves force=false", async () => {
  const { client, requests } = mockClient(({ url }) =>
    url.pathname.endsWith("menu-locations")
      ? jsonResponse({ primary: { name: "Main menu" } })
      : jsonResponse([{ id: 1 }], 200, [1, 1]),
  );
  const result = await listMenus(client, { includeLocations: true });
  assert.deepEqual(result.locations, { primary: { name: "Main menu" } });
  await deleteMenuItem(client, { id: 2, force: false });
  assert.equal(requests[3].url.searchParams.get("force"), "false");
});

test("Media alt text can be cleared and categories support resource pagination", async () => {
  const { client, requests } = mockClient((_, index) =>
    index === 0 ? jsonResponse({ id: 4, alt_text: "" }) : jsonResponse([], 200, [0, 0]),
  );
  assert.deepEqual(await updateMedia(client, { mediaId: 4, data: { altText: "" } }), { id: 4, alt_text: "" });
  assert.deepEqual(requestBody(requests[0]), { alt_text: "" });
  const categories = { type: "taxonomy", resource: "categories" } as const;
  const categoryResult = await listResource(client, { target: categories, parent: 0, hideEmpty: false });
  assert.ok("items" in categoryResult);
  assert.deepEqual(categoryResult.items, []);
  assert.equal(requests[1].url.pathname, "/site/wp-json/wp/v2/categories");
  assert.equal(requests[1].url.searchParams.get("parent"), "0");
  assert.equal(requests[1].url.searchParams.get("hide_empty"), "false");
});

test("Connections preserve same-origin paths and passwords and reject cross-origin URLs and queries", async () => {
  const mock = mockClient(() => jsonResponse({ id: 1 }));
  const stored = { name: "demo", siteUrl: "https://example.test/old/", username: "admin", appPassword: "app-secret" };
  const connection = createWordPressClient(stored, "https://example.test/new/", {
    fetchImpl: mock.fetchImplementation,
  });
  await getResource(connection, { target, id: 1 });
  assert.equal(connection.siteUrl, "https://example.test/new");
  assert.equal(mock.requests[0].url.pathname, "/new/wp-json/wp/v2/posts/1");
  assert.equal(
    new Headers(mock.requests[0].init.headers).get("Authorization"),
    `Basic ${Buffer.from("admin:app-secret").toString("base64")}`,
  );
  assert.throws(() => createWordPressClient(stored, "https://other.test/"), /same origin/);
  assert.throws(() => normalizeClientSiteUrl("https://example.test/?x=1"), /query string/);
});

test("Public REST discovery uses live anonymous GET and OPTIONS requests", async () => {
  const mock = mockClient(() => jsonResponse({ namespaces: ["wp/v2"], routes: {} }));
  const connection = createWordPressClient(
    { name: "demo", siteUrl: "https://example.test", username: "admin", appPassword: "secret" },
    undefined,
    { fetchImpl: mock.fetchImplementation },
  );
  const input = { domain: "example.test", detail: "full" } as const;
  const first = await getApiRoute(connection, input);
  assert.deepEqual(await getApiRoute(connection, input), first);
  assert.equal(mock.requests.length, 2);
  assert.equal(new Headers(mock.requests[0].init.headers).get("Authorization"), null);
  await getApiRoute(connection, { ...input, apiPath: "wp/v2/posts" });
  assert.equal(mock.requests[2].init.method, "OPTIONS");
  assert.equal(mock.requests[0].url.pathname, "/wp-json/");
});

test("Public MCP routes use client settings and authenticated operations receive complete connections", async () => {
  const mock = mockClient(() => jsonResponse({ namespaces: [], routes: {} }));
  await executeWpApiTool(
    "wp_route_query",
    { domain: "example.test", detail: "full" },
    { fetchImpl: mock.fetchImplementation },
  );
  assert.equal(new Headers(mock.requests[0].init.headers).get("Authorization"), null);
  const entity = mockClient(() => jsonResponse({ id: 8 }));
  assert.deepEqual(
    await executeWpApiTool(
      "wp_post_query",
      { operation: "get", postType: "post", id: 8, client: "demo" },
      {
        resolveClientImpl: async () => entity.client,
      },
    ),
    { id: 8 },
  );
});

test("Tool errors preserve WordPress error codes", async () => {
  assert.equal(
    toolError(new WordPressError("Access denied", { status: 403, wordpressCode: "rest_forbidden" })).code,
    "rest_forbidden",
  );
});

test("Authenticated routes use saved paths and credentials, refresh on every call and reject conflicting inputs", async () => {
  const mock = mockClient((_, index) =>
    jsonResponse({
      namespace: "wp/v2",
      methods: ["GET"],
      schema: { properties: { revision: { type: "integer", default: index } } },
    }),
  );
  const connection = createWordPressClient(
    { name: "demo", siteUrl: "https://example.test/site", username: "admin", appPassword: "secret" },
    undefined,
    { fetchImpl: mock.fetchImplementation },
  );
  const context = { resolveClientImpl: async () => connection };
  const input = { client: "demo", apiPath: "wp/v2/posts", detail: "full" };
  const first = (await executeWpApiTool("wp_route_query", input, context)) as {
    mode: string;
    url: string;
    schema: unknown;
  };
  const second = (await executeWpApiTool("wp_route_query", input, context)) as typeof first;
  assert.equal(first.mode, "authenticated");
  assert.equal(first.url, "https://example.test/site/wp-json/wp/v2/posts");
  assert.notDeepEqual(first.schema, second.schema);
  assert.equal(mock.requests.length, 2);
  assert.equal(mock.requests[0].init.method, "OPTIONS");
  assert.equal(
    new Headers(mock.requests[0].init.headers).get("Authorization"),
    `Basic ${Buffer.from("admin:secret").toString("base64")}`,
  );
  await executeWpApiTool("wp_route_query", { client: "demo" }, context);
  assert.equal(mock.requests[2].init.method, "GET");
  assert.equal(mock.requests[2].url.pathname, "/site/wp-json/");
  for (const invalid of [
    {},
    { client: "" },
    { client: "demo", domain: "other.test" },
    { domain: "example.test", refresh: true },
  ]) {
    await assert.rejects(executeWpApiTool("wp_route_query", invalid, context));
  }
  assert.equal(mock.requests.length, 3);
});

test("Route directories paginate methods and expose field constraints and nested definitions on demand", async () => {
  const definition = { type: "object", required: true, properties: { title: { type: "string", maxLength: 30 } } };
  const mock = mockClient(({ init }) =>
    jsonResponse(
      init.method === "GET"
        ? {
            routes: Object.fromEntries(
              Array.from({ length: 25 }, (_, index) => [`/wp/v2/item-${index}`, { methods: ["GET"] }]),
            ),
          }
        : { endpoints: [{ methods: ["POST"], args: { payload: definition } }] },
    ),
  );
  const directory = await getApiRoute(mock.client, { domain: "example.test", section: "routes" });
  const summary = directory.schema as { routes: Array<{ methods: string[] }>; hasMore: boolean; total: number };
  assert.equal(summary.routes.length, 20);
  assert.equal(summary.total, 25);
  assert.equal(summary.hasMore, true);
  assert.deepEqual(summary.routes[0].methods, ["GET"]);
  const input = {
    domain: "example.test",
    apiPath: "wp/v2/posts",
    section: "arguments",
    httpMethod: "POST",
    names: ["payload"],
  } as const;
  const overview = await getApiRoute(mock.client, { ...input, names: [...input.names] });
  assert.deepEqual((overview.schema as { items: unknown[] }).items, [
    { name: "payload", methods: ["POST"], type: "object", required: true, propertyCount: 1 },
  ]);
  const full = await getApiRoute(mock.client, {
    ...input,
    names: [...input.names],
    detail: "full",
    propertyPath: ["title"],
  });
  assert.deepEqual(
    (full.schema as { items: Array<{ definition: unknown }> }).items[0].definition,
    definition.properties.title,
  );
});

test("Authenticated route permission failures never trigger anonymous retries", async () => {
  const mock = mockClient(() => jsonResponse({ code: "rest_forbidden", message: "Permission denied" }, 403));
  const connection = createWordPressClient(
    { name: "demo", siteUrl: "https://example.test", username: "admin", appPassword: "secret" },
    undefined,
    { fetchImpl: mock.fetchImplementation },
  );
  await assert.rejects(
    executeWpApiTool(
      "wp_route_query",
      { client: "demo", apiPath: "wp/v2/settings" },
      {
        resolveClientImpl: async () => connection,
      },
    ),
    (error: unknown) => error instanceof WordPressError && toolError(error).code === "rest_forbidden",
  );
  assert.equal(mock.requests.length, 1);
});
