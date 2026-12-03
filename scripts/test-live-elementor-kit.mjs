import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { listStoredClients, resolveWordPressConnection } from "../build/src/connections/registry.js";
import { createWpApiMcpServer } from "../build/src/mcp/server.js";

/** 使用指定主机的已保存连接验证真实 MCP Kit 查询，仅输出结构和统计信息。 */
async function main() {
  const hostname = process.argv[2];
  if (!hostname) throw new Error("Provide a hostname.");
  const matches = (await listStoredClients()).filter((item) => new URL(item.siteUrl).hostname === hostname);
  assert.equal(matches.length, 1, "Expected exactly one saved connection for this hostname.");
  const saved = matches[0];
  const requests = [];
  const connection = await resolveWordPressConnection({ client: saved.name }, {
    /** 限制实测为选定站点的 GET，并记录响应结构以定位接口兼容问题。 */
    fetchImpl: async (url, init = {}) => {
      const target = new URL(String(url));
      assert.equal(target.origin, new URL(saved.siteUrl).origin);
      assert.equal(init.method ?? "GET", "GET");
      const response = await fetch(url, { ...init, redirect: "error" });
      const body = await response.clone().json().catch(() => null);
      requests.push({ path: target.pathname, status: response.status, type: typeof body,
        keys: body && typeof body === "object" ? Object.keys(body) : [],
        activeKitResponse: target.pathname.endsWith("/settings/elementor_active_kit") ? body : undefined,
        code: typeof body?.code === "string" ? body.code : undefined });
      return response;
    }
  });
  const server = createWpApiMcpServer({
    /** 只允许调用指定的已保存连接，禁止测试期间覆盖站点。 */
    resolveConnectionImpl: async (input) => {
      assert.equal(input.client, saved.name);
      assert.equal(input.siteUrl, undefined);
      return connection;
    }
  });
  const client = new Client({ name: "live-elementor-kit-check", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const listed = await client.listTools();
    const tool = listed.tools.find((item) => item.name === "wp_elementor_kit_query");
    assert.equal(tool?.annotations?.readOnlyHint, true);
    const response = await client.callTool({ name: "wp_elementor_kit_query", arguments: { client: saved.name } });
    console.log(JSON.stringify({ site: saved.siteUrl, requests, isError: response.isError === true }));
    if (response.isError) {
      console.log(JSON.stringify({ error: response.structuredContent ?? response.content }));
      throw new Error("Live Kit query failed.");
    }
    const result = response.structuredContent.result;
    assert.ok(Number.isSafeInteger(result.kit_id) && result.kit_id > 0);
    assert.ok(result.settings && typeof result.settings === "object");
    assert.equal(requests.length, 2);
    console.log(JSON.stringify({ passed: true, kitId: result.kit_id, settingCount: Object.keys(result.settings).length,
      settingKeys: Object.keys(result.settings), settingsBytes: Buffer.byteLength(JSON.stringify(result.settings)) }));
  } finally {
    await client.close();
    await server.close();
  }
}

// 只输出简短失败原因，避免泄露连接配置或认证请求头。
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
