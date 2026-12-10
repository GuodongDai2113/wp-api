import test from "node:test";
import assert from "node:assert/strict";
import { WordPressClient } from "../../../core/index.js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installPackage, updatePackage, activatePackage } from "../../../features/extension/packages/service.js";
import { mockClient, jsonResponse, requestBody, type CapturedRequest } from "../helpers.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWpApiMcpServer } from "../../../mcp/server.js";

test("packages 组通过 MCP 执行安装更新，并在读取账号前拒绝越界文件", async t => {
  const directory = await mkdtemp(join(tmpdir(), "wp-package-mcp-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "demo.zip");
  await writeFile(file, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const mock = mockClient(request => request.url.pathname.endsWith("wp/v2/plugins")
    ? jsonResponse([{ plugin: "chufan/chufan", status: "active" }])
    : jsonResponse({ success: true, action: "updated", theme_slug: "demo" }));
  let resolutions = 0;
  const server = createWpApiMcpServer({
    extensions: ["packages"], allowedLocalRoots: [directory],
    /** 记录账号解析次数，确保路径校验先于远端操作。 */
    resolveClientImpl: async () => { resolutions++; return mock.client; }
  });
  const client = new Client({ name: "package-mcp", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(right);
  await client.connect(left);
  const result = await client.callTool({ name: "wp_packages_install", arguments: { client: "test", packageType: "theme", file } });
  assert.equal(result.isError, undefined);
  assert.equal(resolutions, 1);
  assert.equal(mock.requests[1].url.pathname, "/site/wp-json/chufan/v1/themes/install");
  const denied = await client.callTool({ name: "wp_packages_install", arguments: { client: "test", packageType: "theme", file: tmpdir() } });
  assert.equal(denied.isError, true);
  assert.equal(resolutions, 1);
});

test("应用密码认证失败时原样返回 401，不上传或尝试旧签名认证", async () => {
  const mock = mockClient(() => jsonResponse({ code: "application_password_required", message: "Application password required" }, 401));
  await assert.rejects(installPackage(mock.client, { packageType: "plugin", file: "demo.zip" }), /Application password required/);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].init.method, "GET");
});

for (const failure of ["install", "permission", "cleanup", "http-url", "missing-url"] as const) {
  test(`插件安装的 ${failure} 场景始终尝试清理且不重复安装`, async t => {
    const directory = await mkdtemp(join(tmpdir(), "wp-package-failure-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, "demo.zip");
    await writeFile(file, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const mock = mockClient(request => {
      if (request.url.pathname.endsWith("wp/v2/plugins")) return jsonResponse([{ plugin: "chufan/chufan", status: "active" }]);
      if (request.url.pathname.endsWith("wp/v2/media")) return jsonResponse({ id: 77, source_url: failure === "missing-url" ? undefined : `${failure === "http-url" ? "http" : "https"}://example.test/demo.zip` });
      if (request.init.method === "DELETE") return failure === "cleanup" ? jsonResponse({ code: "cleanup_failed", message: "Cleanup failed" }, 500) : jsonResponse({ deleted: true });
      return failure === "cleanup" ? jsonResponse({ success: true, action: "updated" })
        : jsonResponse({ code: "plugin_update_forbidden", message: "Install rejected" }, failure === "permission" ? 403 : 500);
    });
    if (failure === "cleanup") assert.deepEqual(await updatePackage(mock.client, { packageType: "plugin", file }), { success: true, action: "updated" });
    else await assert.rejects(installPackage(mock.client, { packageType: "plugin", file }), failure === "http-url" ? /HTTPS/ : failure === "missing-url" ? /source URL/ : /Install rejected/);
    assert.equal(mock.requests.filter(request => request.init.method === "DELETE").length, 1);
    assert.equal(mock.requests.filter(request => request.url.pathname.endsWith("plugins/update")).length, ["http-url", "missing-url"].includes(failure) ? 0 : 1);
  });
}

/** 验证新版接口仅使用客户端应用密码，不发送旧签名头。 */
function assertApplicationPassword(request: CapturedRequest): void {
  const headers = new Headers(request.init.headers);
  assert.equal(headers.get("Authorization"), `Basic ${Buffer.from("admin:app-secret").toString("base64")}`);
  for (const header of ["X-Chufan-Signature", "X-Chufan-Timestamp", "X-Chufan-Nonce"]) assert.equal(headers.has(header), false);
}

test("主题安装更新与激活使用应用密码，插件经临时媒体安装更新后清理", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-package-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "demo.zip");
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]);
  await writeFile(file, bytes);
  const mock = mockClient((request) => {
    assertApplicationPassword(request);
    if (request.url.pathname.endsWith("wp/v2/plugins")) return jsonResponse([{ plugin: "chufan/chufan", status: "active" }]);
    if (request.url.pathname.endsWith("wp/v2/media")) return jsonResponse({ id: 77, source_url: "https://example.test/demo.zip" });
    if (request.init.method === "DELETE") return jsonResponse({ deleted: true });
    return jsonResponse({ success: true });
  });
  const client = new WordPressClient({ baseUrl: "https://example.test/site", authentication: { username: "admin", applicationPassword: "app-secret" }, fetchImplementation: mock.fetchImplementation });
  await installPackage(client, { packageType: "theme", file });
  assert.deepEqual(Buffer.from(mock.requests[1].init.body as Uint8Array), bytes);
  assert.equal(new Headers(mock.requests[1].init.headers).get("X-Chufan-Theme-Slug"), "demo");
  await activatePackage(client, { packageType: "theme", package: "demo" });
  await installPackage(client, { packageType: "plugin", file });
  assert.deepEqual(requestBody(mock.requests[6]), { plugin_name: "demo", package_url: "https://example.test/demo.zip" });
  assert.equal(mock.requests[7].init.method, "DELETE");
  assert.equal(mock.requests[7].url.pathname, "/site/wp-json/wp/v2/media/77");
  assert.equal(mock.requests[7].url.searchParams.get("force"), "true");
  assert.equal(new Headers(mock.requests[1].init.headers).get("Content-Type"), "application/zip");
  assert.equal(mock.requests[1].url.pathname, "/site/wp-json/chufan/v1/themes/install");
  assert.equal(mock.requests[3].url.pathname, "/site/wp-json/chufan/v1/themes/demo/status");
  assert.deepEqual(requestBody(mock.requests[3]), { status: "active" });
  await updatePackage(client, { packageType: "theme", file });
  await updatePackage(client, { packageType: "plugin", file });
  assert.equal(mock.requests[9].url.pathname, "/site/wp-json/chufan/v1/themes/install");
  assert.equal(mock.requests[12].url.pathname, "/site/wp-json/chufan/v1/plugins/update");
});

test("插件未启用时不会上传，仍拒绝伪装 ZIP", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-package-check-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "demo.zip");
  await writeFile(file, "not a zip");
  const active = mockClient(() => jsonResponse([{ plugin: "chufan/chufan", status: "active" }]));
  await assert.rejects(installPackage(active.client, { packageType: "plugin", file }), /not a valid ZIP/);
  await assert.rejects(installPackage(active.client, { packageType: "theme", file }), /not a valid ZIP/);
  assert.ok(active.requests.every((request) => request.init.method === "GET"));
  const inactive = mockClient(() => jsonResponse([]));
  await assert.rejects(installPackage(inactive.client, { packageType: "plugin", file }), /not installed and active/);
  assert.equal(inactive.requests.length, 1);
});
