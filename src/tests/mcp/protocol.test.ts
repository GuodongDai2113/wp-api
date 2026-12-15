import assert from "node:assert/strict";
import { tools } from "../../mcp/registry/index.js";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer, WP_API_TOOL_NAMES, isToolEnabled } from "../../mcp/index.js";

/** 验证实际协议暴露的工具、公共参数和本地查询，记录可重复对比的 JSON 字节数。 */
for (const extensions of [undefined, []]) {
  test(extensions ? "Base tool protocol contract" : "Default protocol contract", async (t) => {
    const server = createWpApiMcpServer({ extensions });
    const client = new Client({ name: "protocol-test", version: "1" });
    t.after(async () => {
      await client.close();
      await server.close();
    });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await server.connect(right);
    await client.connect(left);
    const list = await client.listTools();
    assert.equal(list.tools.length, 20);
    assert.deepEqual(
      list.tools.map((tool) => tool.name).sort(),
      WP_API_TOOL_NAMES.filter((name) => isToolEnabled(name, extensions)).sort(),
    );
    for (const tool of list.tools) {
      assert.deepEqual(tool.annotations, tools.get(tool.name)?.annotations);
      assert.equal(Boolean(tool.inputSchema.properties?.detail), tool.name.endsWith("_query"));
      assert.equal(Boolean(tool.inputSchema.properties?.find), tool.name.endsWith("_query"));
      assert.ok(tool.outputSchema?.properties?.result);
    }
    const sizes = [Buffer.byteLength(JSON.stringify(list))];
    for (const args of [{}, { detail: "full" }, { find: { text: "title" } }]) {
      const result = await client.callTool({ name: "wp_schema_query", arguments: args });
      assert.ok(!result.isError && result.structuredContent && Object.hasOwn(result.structuredContent, "result"));
      sizes.push(Buffer.byteLength(JSON.stringify(result)));
    }
    t.diagnostic("Byte counts for tool list, schema overview, full schema and text search: " + sizes.join(", "));
    const invalid = await client.callTool({ name: "wp_schema_query", arguments: { detail: "invalid" } });
    assert.equal(invalid.isError, true);
  });
}
