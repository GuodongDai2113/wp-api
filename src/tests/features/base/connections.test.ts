import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigStore } from "../../../core/accounts/store.js";
import { WordPressClient } from "../../../core/index.js";
import { startConfigServer } from "../../../../app/server.js";

/** 测试用账号，所有网络请求均使用替身或回环地址。 */
const account = {
  /** 账号名称。 */
  name: "demo",
  /** 测试站点地址。 */
  siteUrl: "https://example.test/site",
  /** 测试登录名。 */
  username: "tester",
  /** 测试应用密码。 */
  appPassword: "app-secret-中文",
};

test("JSON 初始化、密文保存、重启解密、重名校验与顺序新增", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wp-json-store-"));
  const store = new ConfigStore({ directory });
  assert.deepEqual(await store.listClients(), []);
  await store.saveClient(account);
  const raw = await readFile(join(directory, "accounts.json"), "utf8");
  assert.doesNotMatch(raw, /app-secret/);
  const encrypted = JSON.parse(raw).accounts[0];
  assert.match(encrypted.app_password.nonce, /^[0-9a-f]{24}$/);
  assert.deepEqual(Object.keys(encrypted).sort(), ["app_password", "name", "siteUrl", "username"].sort());
  assert.equal((await readFile(join(directory, "accounts.key"))).length, 32);
  assert.deepEqual(await new ConfigStore({ directory }).getClient("demo"), account);
  assert.doesNotMatch(JSON.stringify(await store.listClientsForConfiguration()), /secret|ciphertext/);
  await assert.rejects(store.saveClient(account), /already exists/);
  for (let index = 0; index < 8; index++) await new ConfigStore({ directory }).saveClient({ ...account, name: `item-${index}` });
  assert.equal((await store.listClients()).length, 9);
  await assert.rejects(store.saveClient({ ...account, name: "item-0" }, "demo"), /already exists/);
  await store.saveClient({ ...account, name: "renamed" }, "demo");
  assert.equal(await store.getClient("demo"), null);
  assert.deepEqual(await store.getClient("renamed"), { ...account, name: "renamed" });
  await store.removeClient("renamed");
  await assert.rejects(store.removeClient("renamed"), /not found/);
});

test("密文篡改无法解密，密钥丢失与损坏文件不自动覆盖", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wp-json-integrity-"));
  const store = new ConfigStore({ directory });
  await store.saveClient(account);
  const file = join(directory, "accounts.json");
  const original = await readFile(file, "utf8");
  const swapped = JSON.parse(original);
  swapped.accounts[0].app_password.tag = "00".repeat(16);
  await writeFile(file, JSON.stringify(swapped));
  await assert.rejects(store.getClient("demo"), /解密失败/);
  await writeFile(file, original);
  await unlink(join(directory, "accounts.key"));
  await assert.rejects(store.getClient("demo"), /密钥丢失/);
  await assert.rejects(readFile(join(directory, "accounts.key")), { code: "ENOENT" });
  assert.equal(await readFile(file, "utf8"), original);
  await writeFile(file, '{"accounts":[{"app_password":"plaintext"}]}');
  await assert.rejects(store.listClients(), /格式无效/);
  assert.equal(await readFile(file, "utf8"), '{"accounts":[{"app_password":"plaintext"}]}');
});

test("仅内部连接解析获得解密后的 WordPress 应用密码", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wp-json-connection-"));
  await new ConfigStore({ directory }).saveClient(account);
  const connection = await WordPressClient.fromSaved({ client: "demo" }, {
    accountDirectory: directory,
    /** 验证认证头，不请求外部站点。 */
    fetchImpl: async (_url, init) => {
      assert.equal(new Headers(init?.headers).get("Authorization"), `Basic ${Buffer.from(`${account.username}:${account.appPassword}`).toString("base64")}`);
      return new Response('{"id":1}', { headers: { "Content-Type": "application/json" } });
    }
  });
  assert.ok(connection instanceof WordPressClient);
  assert.equal(connection.name, account.name);
  assert.equal(connection.siteUrl, account.siteUrl);
  assert.deepEqual(JSON.parse(JSON.stringify(connection)), { name: account.name, siteUrl: account.siteUrl });
  assert.deepEqual((await connection.request({ method: "GET", path: "wp/v2/users/me" })).data, { id: 1 });
});

test("配置页面直接管理账号，编辑留空保留应用密码，旧数据库接口不可用", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-json-ui-"));
  const server = await startConfigServer({ openBrowser: false, accountDirectory: directory });
  t.after(() => server.close());
  const headers = { Authorization: `Bearer ${new URL(server.url).hash.slice(7)}`, Origin: server.origin, "Content-Type": "application/json" };
  assert.equal((await fetch(`${server.origin}/api/clients`)).status, 401);
  assert.equal((await fetch(`${server.origin}/api/setup`, { headers })).status, 404);
  assert.deepEqual(await (await fetch(`${server.origin}/api/clients`, { headers })).json(), { clients: [] });
  assert.equal((await fetch(`${server.origin}/api/clients`, { method: "POST", headers, body: JSON.stringify(account) })).status, 200);
  assert.equal((await fetch(`${server.origin}/api/clients`, { method: "POST", headers, body: JSON.stringify(account) })).status, 400);
  assert.equal((await fetch(`${server.origin}/api/clients`, { method: "PUT", headers, body: JSON.stringify({ ...account, name: "edited", originalName: "demo", appPassword: "" }) })).status, 200);
  const store = new ConfigStore({ directory });
  assert.deepEqual(await store.getClient("edited"), { ...account, name: "edited" });
  const response = await (await fetch(`${server.origin}/api/clients`, { headers })).text();
  assert.doesNotMatch(response, /app-secret|ciphertext/);
  assert.equal((await fetch(`${server.origin}/api/clients/edited`, { method: "DELETE", headers })).status, 200);
  assert.deepEqual(await store.listClients(), []);
});


test("客户实体从 JSON 重新加载最新配置并直接执行批量请求", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wp-client-entity-"));
  const store = new ConfigStore({ directory });
  await store.saveClient(account);
  const first = await WordPressClient.fromSaved({ client: account.name }, { accountDirectory: directory });
  await store.saveClient({ ...account, siteUrl: "https://example.test/new", appPassword: "updated-secret" }, account.name);
  const client = await WordPressClient.fromSaved({ client: account.name }, {
    accountDirectory: directory,
    /** 验证实体使用重新读取的站点、密码和批量接口。 */
    fetchImpl: async (url, init) => {
      assert.equal(String(url), "https://example.test/new/wp-json/batch/v1");
      assert.equal(new Headers(init?.headers).get("Authorization"), `Basic ${Buffer.from(`${account.username}:updated-secret`).toString("base64")}`);
      return Response.json({ responses: [{ status: 200, headers: {}, body: { id: 1 } }] });
    }
  });
  assert.equal(first.siteUrl, account.siteUrl);
  const result = await client.batch([{ id: "post", request: { method: "GET", path: "wp/v2/posts/1" } }]);
  assert.equal(result.succeeded, 1);
  await assert.rejects(WordPressClient.fromSaved({ client: account.name, siteUrl: "https://other.test" }, { accountDirectory: directory }), /same origin/);
  await assert.rejects(WordPressClient.fromSaved({ client: "missing" }, { accountDirectory: directory }), /not found/);
});
