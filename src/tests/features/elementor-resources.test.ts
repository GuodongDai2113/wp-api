import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer } from "../../mcp/server.js";
import { batchCreateResources, batchUpdateResources, listResource } from "../../features/resources/service.js";
import { mockClient, jsonResponse, requestBody } from "./helpers.js";

/** 测试统一使用的 Elementor 模板库目标。 */
const target = { type: "post", resource: "elementor_library" } as const;

test("仅启用资源组即可通过 MCP 查询、创建、更新及删除模板库", async (t) => {
  const mock = mockClient((request) => jsonResponse(
    request.init.method === "GET" && !request.url.pathname.endsWith("/42") ? [{ id: 42 }] : { id: 42 }, 200, [1, 1]));
  const server = createWpApiMcpServer({ toolGroups: ["resources"],
    resolveConnectionImpl: async () => ({ client: mock.client, siteUrl: "https://example.test/site", chufanPassword: "" }) });
  const client = new Client({ name: "elementor-resource-test", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const calls = [
    { name: "wp_resource_query", arguments: { operation: "count" } },
    { name: "wp_resource_query", arguments: { operation: "list", fields: ["id", "meta._elementor_data"] } },
    { name: "wp_resource_query", arguments: { operation: "get", id: 42, context: "edit" } },
    { name: "wp_resource_create", arguments: { data: { title: "模板", meta: { _elementor_data: "[]" } } } },
    { name: "wp_resource_update", arguments: { id: 42, data: { title: "新模板" } } },
    { name: "wp_resource_delete", arguments: { id: 42 } }
  ];
  for (const call of calls) {
    const result = await client.callTool({ name: call.name, arguments: { ...call.arguments, client: "demo", target } });
    assert.notEqual(result.isError, true, JSON.stringify(result));
  }
  assert.equal(mock.requests.length, 6);
  for (const request of mock.requests) assert.match(request.url.pathname, /\/wp\/v2\/elementor_library(?:\/42)?$/);
  assert.equal(mock.requests[1].url.searchParams.get("_fields"), "id,meta");
  assert.equal(mock.requests[2].url.searchParams.get("context"), "edit");
  assert.deepEqual(requestBody(mock.requests[3]).meta, { _elementor_data: "[]" });
  assert.equal(mock.requests[5].url.searchParams.get("force"), "false");
  const rejected = await client.callTool({ name: "wp_resource_create", arguments: {
    client: "demo", target, data: { title: "模板", categories: [1] }
  } });
  assert.equal(rejected.isError, true);
  assert.equal(mock.requests.length, 6);
});

test("模板库导出保留私有 meta，并可直接用于批量创建和更新", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-elementor-resources-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "templates.json");
  const meta = { _elementor_data: "[]", _elementor_page_settings: { background_color: "#fff" }, _elementor_template_type: "section" };
  const source = mockClient(() => jsonResponse([{ id: 42, title: { raw: "模板" }, meta, categories: [] }], 200, [1, 1]));
  await listResource(source.client, { target, exportOnly: true, outputFile: file });
  assert.equal(source.requests[0].url.searchParams.get("context"), "edit");
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), [{ id: 42, data: { title: "模板", meta } }]);
  const destination = mockClient(() => jsonResponse({ responses: [{ status: 200, body: { id: 42 } }] }));
  assert.equal((await batchCreateResources(destination.client, { target, jsonFile: file })).succeeded, 1);
  assert.equal((await batchUpdateResources(destination.client, { target, jsonFile: file })).succeeded, 1);
  for (const [index, request] of destination.requests.entries()) {
    const batch = requestBody(request).requests as { path: string; body: unknown }[];
    assert.equal(new URL(batch[0].path, "https://example.test").pathname, index === 0 ? "/wp/v2/elementor_library" : "/wp/v2/elementor_library/42");
    assert.deepEqual(batch[0].body, { title: "模板", meta });
  }
});
