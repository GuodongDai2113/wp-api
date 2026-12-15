import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";
import { toToolResult } from "../../../mcp/result-presenter.js";
import { executeWpApiTool } from "../../../mcp/index.js";
import { jsonResponse, mockClient } from "../helpers.js";

test("Write results preserve large bodies and per-item failure states", async () => {
  const data = {
    total: 150,
    failed: 1,
    items: Array.from({ length: 150 }, (_, id) => ({
      id,
      success: id !== 149,
      content: "Body".repeat(5000),
      error: id === 149 ? { message: "Failure".repeat(1000) } : null,
    })),
  };
  const response = await toToolResult("wp_post_upsert", data, {});
  assert.deepEqual(response.structuredContent.result, data);
  assert.ok("isError" in response && response.isError);
});

/** 写入请求保留原始实体，废弃参数必须在发送远端请求前报错。 */
test("Writes reject detail before execution and retain full REST fields", async (t) => {
  const entity = { id: 7, content: { raw: "正文" }, excerpt: { raw: "摘要" }, meta: { custom: 1 } };
  const mock = mockClient(({ init }) =>
    jsonResponse(init.method === "DELETE" ? { deleted: true, previous: entity } : entity),
  );
  const context = { resolveClientImpl: async () => mock.client };
  const server = createWpApiMcpServer(context);
  const client = new Client({ name: "write-output", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(left);
  await client.connect(right);
  const args = { client: "demo", postType: "post", operation: "update", id: 7, data: { title: "Saved" } };
  const invalid = await client.callTool({ name: "wp_post_upsert", arguments: { ...args, detail: "full" } });
  assert.equal(invalid.isError, true);
  await assert.rejects(executeWpApiTool("wp_post_upsert", { ...args, detail: "overview" }, context), /query tools/);
  assert.equal(mock.requests.length, 0);
  const write = await client.callTool({ name: "wp_post_upsert", arguments: args });
  assert.deepEqual(write.structuredContent, { result: entity });
  const deletion = await client.callTool({
    name: "wp_post_delete",
    arguments: { client: "demo", postType: "post", id: 7, force: true },
  });
  assert.deepEqual(deletion.structuredContent, { result: { deleted: true, previous: entity } });
  assert.ok(mock.requests.every(({ url }) => !url.searchParams.has("_fields")));
});

test("Only MCP queries expose both detail levels without truncating full REST output or directories", async (t) => {
  const data = {
    namespaces: ["wp/v2"],
    routes: Object.fromEntries(
      Array.from({ length: 150 }, (_, index) => [
        `/wp/v2/type-${index}`,
        { namespace: "wp/v2", methods: ["GET"], description: "Definition".repeat(100) },
      ]),
    ),
  };
  const server = createWpApiMcpServer({ fetchImpl: async () => jsonResponse(data) });
  const client = new Client({ name: "output-mode-test", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const tools = (await client.listTools()).tools;
  assert.equal(
    tools.some((tool) => tool.name === "wp_result_read"),
    false,
  );
  assert.equal(
    tools.some((tool) => tool.name === "wp_api_route"),
    false,
  );
  const routeTool = tools.find((tool) => tool.name === "wp_route_query");
  assert.ok(routeTool?.inputSchema.properties?.client);
  assert.equal(routeTool?.inputSchema.properties?.refresh, undefined);
  const removed = await client.callTool({ name: "wp_result_read", arguments: {} });
  assert.equal(removed.isError, true);
  for (const tool of tools) {
    if (tool.name.endsWith("_query"))
      assert.deepEqual((tool.inputSchema.properties?.detail as { enum: string[] }).enum, ["overview", "full"]);
    else assert.equal(tool.inputSchema.properties?.detail, undefined);
  }
  const full = await client.callTool({ name: "wp_route_query", arguments: { domain: "example.test", detail: "full" } });
  assert.equal(full.isError, undefined);
  assert.deepEqual((full.structuredContent as { result: { schema: unknown } }).result.schema, data);
  const directory = await client.callTool({
    name: "wp_route_query",
    arguments: { domain: "example.test", section: "routes", limit: 150 },
  });
  assert.equal(directory.isError, undefined);
  assert.equal(
    (directory.structuredContent as { result: { schema: { routes: unknown[] } } }).result.schema.routes.length,
    150,
  );
  const schemas = await client.callTool({ name: "wp_schema_query", arguments: { detail: "full" } });
  assert.equal(schemas.isError, undefined);
  assert.ok(
    (schemas.structuredContent as { result: { schemas: Record<string, unknown>[] } }).result.schemas.every(
      (schema) => "writeShape" in schema,
    ),
  );
});

test("Overviews preserve error details and nested business fields", async () => {
  const data = {
    items: [
      {
        id: 1,
        content: "Body",
        custom: { content: "Custom value", meta: { key: 1 } },
        error: { content: "Recovery details", settings: { retry: false } },
      },
    ],
  };
  const result = (await toToolResult("wp_post_query", data, {})).structuredContent.result as typeof data;
  assert.equal("content" in result.items[0], false);
  assert.deepEqual(result.items[0].custom, data.items[0].custom);
  assert.deepEqual(result.items[0].error, data.items[0].error);
  const media = (
    await toToolResult(
      "wp_media_update",
      {
        total: 1,
        items: [
          {
            success: true,
            result: {
              id: 2,
              caption: "Description",
              source_url: "image.webp",
              media_details: { width: 300, height: 200 },
            },
          },
        ],
      },
      {},
    )
  ).structuredContent.result as { items: { result: Record<string, unknown> }[] };
  assert.equal(media.items[0].result.caption, "Description");
  assert.deepEqual(media.items[0].result.media_details, { width: 300, height: 200 });
});

test("Explicit fields override both detail levels without mutating the source", async () => {
  const data = {
    id: 7,
    content: { raw: "Raw text", rendered: "Rendered text" },
    meta: { _custom_key: "A", other: "B" },
  };
  for (const detail of ["overview", "full"] as const) {
    const result = await toToolResult("wp_post_query", data, {}, undefined, detail, {
      operation: "get",
      fields: ["id", "content.raw", "meta._custom_key"],
    });
    assert.deepEqual(result.structuredContent.result, {
      id: 7,
      content: { raw: "Raw text" },
      meta: { _custom_key: "A" },
    });
  }
  assert.equal(data.meta.other, "B");
  assert.equal(data.content.rendered, "Rendered text");
});

test("Pagination distinguishes final pages, complete collections and empty results", async () => {
  for (const tool of ["wp_post_query", "wp_media_query"] as const) {
    for (const [page, total, totalPages, count, complete, nextPage] of [
      [1, 3, 2, 2, false, 2],
      [2, 3, 2, 1, false, null],
      [1, 2, 1, 2, true, null],
      [1, 0, 0, 0, true, null],
    ] as const) {
      const result = await toToolResult(
        tool,
        { items: Array.from({ length: count }, (_, id) => ({ id })), pagination: { total, totalPages } },
        {},
        undefined,
        "overview",
        { operation: "list", page, fields: ["id"] },
      );
      assert.deepEqual((result.structuredContent.result as { pagination: unknown }).pagination, {
        total,
        totalPages,
        page,
        returned: count,
        complete,
        nextPage,
        hasMore: nextPage !== null,
      });
    }
  }
});

test("MCP preserves requested metadata and rejects invalid fields before remote calls", async (t) => {
  const mock = mockClient(() =>
    jsonResponse([{ id: 7, meta: { _custom_key: "A", other: "B" }, content: "Large body" }], 200, [1, 1]),
  );
  const server = createWpApiMcpServer({ resolveClientImpl: async () => mock.client });
  const client = new Client({ name: "projection-test", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  for (const name of ["wp_post_query", "wp_media_query"]) {
    const args = {
      client: "test",
      operation: "list",
      fields: ["id", "meta._custom_key"],
      ...(name === "wp_post_query" ? { postType: "post" } : {}),
    };
    const response = await client.callTool({ name, arguments: args });
    assert.equal(response.isError, undefined);
    assert.equal(mock.requests.at(-1)?.url.searchParams.get("_fields"), "id,meta");
    assert.deepEqual((response.structuredContent as { result: { items: unknown[] } }).result.items, [
      { id: 7, meta: { _custom_key: "A" } },
    ]);
    const before = mock.requests.length;
    const invalid = await client.callTool({ name, arguments: { ...args, fields: ["meta.__proto__.key"] } });
    assert.equal(invalid.isError, true);
    assert.equal(mock.requests.length, before);
  }
  await assert.rejects(executeWpApiTool("wp_post_query", { operation: "count", fields: ["id"] }), /fields requires/);
  await assert.rejects(
    executeWpApiTool("wp_post_query", { operation: "list", exportOnly: true, fields: ["id"] }),
    /fields requires/,
  );
});

test("Wrapper-like entity fields respect exact filtering without recursive trimming", async () => {
  const entity = {
    items: [{ content: "Custom item" }],
    result: { content: "Custom result" },
    previous: { meta: { key: "Previous value" } },
    content: "Body",
    meta: { sku: "A" },
  };
  for (const operation of ["get", "list"]) {
    const data = operation === "get" ? entity : { items: [entity], pagination: { total: 1, totalPages: 1 } };
    for (const tool of ["wp_post_query", "wp_media_query"] as const) {
      const selected = await toToolResult(tool, data, {}, undefined, "overview", {
        operation,
        fields: ["result", "previous", "items"],
      });
      const result = selected.structuredContent.result as Record<string, unknown>;
      assert.deepEqual(operation === "get" ? result : (result.items as unknown[])[0], {
        items: entity.items,
        result: entity.result,
        previous: entity.previous,
      });
    }
    const overview = await toToolResult(
      "wp_post_query",
      data,
      {},
      undefined,
      "overview",
      operation === "get" ? { operation } : {},
    );
    const result = overview.structuredContent.result as Record<string, unknown>;
    const item = operation === "get" ? result : (result.items as Record<string, unknown>[])[0];
    assert.equal("content" in item, false);
    assert.deepEqual(item.result, entity.result);
    assert.deepEqual(item.previous, entity.previous);
    assert.deepEqual(item.items, entity.items);
  }
});
