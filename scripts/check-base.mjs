import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer, executeWpApiTool, EXTENSION_NAMES } from "../build/src/mcp/index.js";

// 使用 npm 自己的文件清单检查最终发布范围，跳过生命周期脚本以免再次触发本检查。
const [pack] = JSON.parse(
  execFileSync(process.execPath, [process.env.npm_execpath, "pack", "--dry-run", "--ignore-scripts", "--json"], {
    encoding: "utf8",
  }),
);
const forbidden =
  /elementor|chufan|jelly-|wp_seo_|wp_inquiry_|wp_packages_(activate|deactivate|install)|custom_code_|\/extension\//i;
for (const { path } of pack.files) {
  assert.match(path, /^(?:package\.json|README\.md|LICENSE|build\/(?:app|bin|src)\/.+)$/);
  assert.doesNotMatch(path, /^build\/src\/(?:core|includes|features)\//);
  assert.doesNotMatch(path, /\/(?:tests|extension)\/|\.map$/);
  if (path.endsWith(".js")) assert.doesNotMatch(readFileSync(path, "utf8"), forbidden, path);
}
assert.ok(pack.files.some((file) => file.path === "LICENSE"));
for (const entry of ["accounts/index", "services/index", "services/base/media/image-worker", "mcp/edition"])
  assert.ok(pack.files.some((file) => file.path === "build/src/" + entry + ".js"));

/** 发布包的每个公共代码入口都必须带有配套类型声明。 */
const manifest = JSON.parse(readFileSync("package.json", "utf8"));
for (const file of Object.values(manifest.exports)) {
  if (!file.endsWith(".js")) continue;
  const path = file.slice(2);
  for (const expected of [path, path.replace(/\.js$/, ".d.ts")])
    assert.ok(
      pack.files.some((entry) => entry.path === expected),
      expected,
    );
}
assert.deepEqual(EXTENSION_NAMES, []);
assert.throws(() => createWpApiMcpServer({ extensions: ["packages"] }), /extensions/);
await assert.rejects(executeWpApiTool("wp_packages_install"), /Unknown MCP tool/);

// 独立进程只加载公开构建，避免全量测试的资源注册掩盖泄漏。
const server = createWpApiMcpServer();
const client = new Client({ name: "public-release-check", version: "1" });
const [left, right] = InMemoryTransport.createLinkedPair();
try {
  await server.connect(right);
  await client.connect(left);
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    [
      "wp_client_query",
      "wp_schema_query",
      "wp_route_query",
      "wp_registry_query",
      "wp_packages_query",
      "wp_post_query",
      "wp_post_upsert",
      "wp_post_delete",
      "wp_term_query",
      "wp_term_upsert",
      "wp_term_delete",
      "wp_menu_query",
      "wp_menu_upsert",
      "wp_menu_delete",
      "wp_settings_query",
      "wp_settings_update",
      "wp_media_query",
      "wp_media_upload",
      "wp_media_update",
      "wp_media_delete",
    ].sort(),
  );
  const schema = await client.callTool({ name: "wp_schema_query", arguments: { full: true } });
  assert.ok(!schema.isError && schema.structuredContent);
  assert.doesNotMatch(JSON.stringify([tools, schema.structuredContent]), forbidden);
  console.log(`Base package verified with ${tools.length} tools and ${pack.entryCount} files.`);
} finally {
  await client.close();
  await server.close();
}
