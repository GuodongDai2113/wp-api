import { writeFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer } from "../build/mcp/server.js";

/** 测量真实 tools/list 与各工具贡献；初始化时间包含注册和内存 transport 握手，不代表冷启动。 */
async function measure(toolGroups) {
  const started = performance.now();
  const server = createWpApiMcpServer({ toolGroups });
  const client = new Client({ name: "profile-benchmark", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(right); await client.connect(left);
    const initializationMs = performance.now() - started;
    const result = await client.listTools();
    return { groups: toolGroups ?? "all", initializationMs, bytes: Buffer.byteLength(JSON.stringify(result)),
      tools: result.tools.map((tool) => ({ name: tool.name, bytes: Buffer.byteLength(JSON.stringify(tool)) })).sort((a, b) => b.bytes - a.bytes) };
  } finally { await client.close(); await server.close(); }
}

const profiles = [];
for (const groups of [undefined, ["resources"], ["resources", "seo"], []]) profiles.push(await measure(groups));
const report = { date: "2026-10-24", measurement: "UTF-8 bytes, same-process registration/handshake timings; no tokenizer or real host measurements.", profiles,
  resourceProfileReduction: 1 - profiles[1].bytes / profiles[0].bytes };
await writeFile(process.argv[2] ?? "COST_PROFILES.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ profiles: profiles.map(({ tools, ...profile }) => ({ ...profile, count: tools.length })), reduction: report.resourceProfileReduction }));
