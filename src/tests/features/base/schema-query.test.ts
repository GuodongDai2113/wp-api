import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { schema } from "../../../features/index.js";
import {
  queryWpSchema,
  WP_SCHEMA_NAMES,
  WP_SCHEMA_SECTIONS,
  type SchemaQueryInput,
} from "../../../features/base/schema/index.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";
import { executeWpApiTool, WP_API_TOOL_NAMES } from "../../../mcp/index.js";

test("Schema exports, inputs and listings agree and sections stay complete", async () => {
  assert.equal(schema.queryWpSchema, queryWpSchema);
  const directory = queryWpSchema();
  assert.ok("schemas" in directory);
  assert.deepEqual(
    directory.schemas.map(({ name }) => name),
    [...WP_SCHEMA_NAMES],
  );
  assert.equal("structures" in directory, false);
  for (const schema of WP_SCHEMA_NAMES) {
    const input: SchemaQueryInput = { schema, detail: "full" };
    const full = queryWpSchema(input);
    assert.ok("writeShape" in full);
    assert.equal(full.name, schema);
    assert.deepEqual(await executeWpApiTool("wp_schema_query", { schema, detail: "full" }), full);
    assert.deepEqual(
      await executeWpApiTool("wp_schema_query", { schema, detail: "overview" }),
      queryWpSchema({ schema }),
    );
    for (const section of WP_SCHEMA_SECTIONS) {
      const result = await executeWpApiTool("wp_schema_query", { schema, section });
      const value: Record<string, unknown> =
        section === "write" ? full.writeShape : section === "response" ? full.responseShape : full.example;
      assert.deepEqual(result, { name: schema, section, value });
    }
  }
  for (const section of ["overview", "full"]) {
    assert.throws(() => queryWpSchema({ schema: "post", section }), /Unknown schema section/);
  }
  await assert.rejects(executeWpApiTool("wp_schema_query", { detail: "summary" }), /detail must be overview or full/);
  assert.throws(() => queryWpSchema({ section: "write" }), /requires a schema name/);
  assert.throws(() => queryWpSchema({ schema: "missing" }), /Unknown schema:/);
  assert.throws(() => queryWpSchema({ schema: "post", section: "missing" }), /Unknown schema section:/);
  assert.equal((WP_API_TOOL_NAMES as readonly string[]).includes("wp_structure_get"), false);
});

test("MCP exposes the current schema API, base tools and compact responses", async (t) => {
  const server = createWpApiMcpServer({ extensions: [] });
  const client = new Client({ name: "schema-query-test", version: "1.0.0" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const { tools } = await client.listTools();
  assert.ok(tools.some(({ name }) => name === "wp_link_query"));
  assert.ok(tools.some(({ name }) => name === "wp_link_replace"));
  assert.equal(
    tools.some(({ name }) => name === "wp_structure_get"),
    false,
  );
  const tool = tools.find(({ name }) => name === "wp_schema_query");
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}).sort(), ["detail", "find", "schema", "section"]);
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.equal(tool.annotations?.openWorldHint, false);
  assert.match(client.getInstructions() ?? "", /wp_schema_query/);
  assert.doesNotMatch(client.getInstructions() ?? "", /wp_structure_get/);
  const result = await client.callTool({ name: "wp_schema_query", arguments: { schema: "post", detail: "overview" } });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, { result: queryWpSchema({ schema: "post" }) });
  assert.deepEqual(result.content, [{ type: "text", text: "Result is available in structuredContent.result.\n" }]);
  const directory = await client.callTool({ name: "wp_schema_query", arguments: {} });
  assert.deepEqual(directory.structuredContent, {
    result: await executeWpApiTool("wp_schema_query", {}, { extensions: [] }),
  });
  const found = await client.callTool({ name: "wp_schema_query", arguments: { find: { text: "post", context: 0 } } });
  assert.equal(found.isError, undefined);
  const matches = (found.structuredContent as { result: { total: number; matches: { snippet: string }[] } }).result;
  assert.ok(matches.total > 0);
  assert.ok(matches.matches.every((match) => match.snippet.toLowerCase() === "post"));
  const invalid = await client.callTool({ name: "wp_schema_query", arguments: { schema: "missing" } });
  assert.equal(invalid.isError, true);
});

test("Media and package registration excludes obsolete tools", async (t) => {
  const server = createWpApiMcpServer();
  const client = new Client({ name: "consolidated-tools-test", version: "1.0.0" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const names = (await client.listTools()).tools.map(({ name }) => name);
  for (const tool of (await client.listTools()).tools.filter(({ name }) => name.startsWith("wp_media_"))) {
    assert.doesNotMatch(JSON.stringify(tool.inputSchema), /categories|media_category/);
  }
  assert.doesNotMatch(JSON.stringify(queryWpSchema({ schema: "media", detail: "full" })), /categories|media_category/);
  const removedCategory = await client.callTool({
    name: "wp_media_update",
    arguments: {
      mediaId: 1,
      data: { categories: [3] },
    },
  });
  assert.equal(removedCategory.isError, true);
  for (const name of ["wp_media_query", "wp_media_upload", "wp_media_update", "wp_media_delete", "wp_packages_query"])
    assert.ok(names.includes(name), `missing tool ${name}`);
  for (const name of [
    "wp_packages_install",
    "wp_packages_activate",
    "wp_packages_deactivate",
    "wp_media_list",
    "wp_media_get",
    "wp_media_batch_import",
    "wp_media_alt_update",
    "wp_media_category_list",
    "wp_package_list",
    "wp_package_get",
    "wp_package_update",
    "wp_package_pack_plugin",
  ])
    assert.equal(names.includes(name), false, `legacy tool remains registered: ${name}`);
  const resourceQuery = (await client.listTools()).tools.find(({ name }) => name === "wp_resource_query");
  assert.doesNotMatch(JSON.stringify(resourceQuery?.inputSchema.properties?.target), /media-categories/);
  assert.throws(() => queryWpSchema({ schema: "media-category" }), /Unknown schema/);
  const removedResource = await client.callTool({
    name: "wp_resource_query",
    arguments: {
      client: "demo",
      operation: "list",
      target: { type: "taxonomy", resource: "media-categories" },
    },
  });
  assert.equal(removedResource.isError, true);
  const apiRoute = (await client.listTools()).tools.find(({ name }) => name === "wp_route_query");
  assert.match(JSON.stringify(apiRoute?.inputSchema.properties?.detail), /"enum":\["overview","full"\]/);
});
