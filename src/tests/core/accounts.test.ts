import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, readFile, writeFile, unlink, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigStore, WordPressClient, queryStoredClients, type StoredClient } from "../../core/index.js";

/** 构造仅用于本地测试的账号，不访问真实站点。 */
function account(name = "demo"): StoredClient {
  return { name, siteUrl: "https://example.test/site", username: "editor", appPassword: "app-password-secret" };
}

/** 为每个测试创建独立目录，并仅清理由 mkdtemp 返回的测试目录。 */
async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "wp-core-accounts-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return {
    directory,
    store: new ConfigStore({ directory }),
    file: join(directory, "accounts.json"),
    key: join(directory, "accounts.key"),
  };
}

test("Empty reads never initialize files or overwrite a concurrent first save", async (t) => {
  const { directory } = await fixture(t);
  const location = join(directory, "first-run");
  const store = new ConfigStore({ directory: location });
  assert.deepEqual(await store.listClientsForConfiguration(), []);
  assert.deepEqual(await readdir(directory), []);
  await Promise.all([store.listClientsForConfiguration(), store.listClients(), store.saveClient(account())]);
  assert.deepEqual(await new ConfigStore({ directory: location }).getClient("demo"), account());
});

test("An empty document reuses an existing key and never replaces an invalid key", async (t) => {
  const { store, key, file } = await fixture(t);
  const empty = JSON.stringify({ version: 1, accounts: [] });
  await writeFile(file, empty);
  await writeFile(key, Buffer.alloc(4));
  await assert.rejects(store.saveClient(account()), /Invalid encryption key/);
  assert.equal(await readFile(file, "utf8"), empty);
  assert.deepEqual(await readFile(key), Buffer.alloc(4));
  await writeFile(key, Buffer.alloc(32, 1));
  await store.saveClient(account());
  assert.deepEqual(await readFile(key), Buffer.alloc(32, 1));
});

test("Account passwords survive encrypted storage and reload", async (t) => {
  const { directory, store, file, key } = await fixture(t);
  assert.deepEqual(await store.listClients(), []);
  await store.saveClient(account());
  assert.equal((await readFile(key)).length, 32);
  const raw = await readFile(file, "utf8");
  assert.doesNotMatch(raw, /app-password|secret/);
  assert.deepEqual(await new ConfigStore({ directory }).getClient("demo"), account());
  assert.deepEqual(await store.listClientsForConfiguration(), [
    { name: "demo", siteUrl: account().siteUrl, username: "editor", passwordSet: true },
  ]);
  assert.deepEqual(await readdir(directory), ["accounts.json", "accounts.key"]);
});

test("Account names are trimmed on save, lookup and rename while passwords stay intact", async (t) => {
  const { store } = await fixture(t);
  await store.saveClient({
    ...account(" demo "),
    username: " editor ",
    siteUrl: "https://example.test/site/",
    appPassword: " secret ",
  });
  assert.deepEqual(await store.getClient(" demo "), { ...account(), appPassword: " secret " });
  await store.saveClient(account(" renamed "), " demo ");
  assert.equal(await store.getClient("demo"), null);
  assert.deepEqual(await store.getClient("renamed"), account("renamed"));
  await store.removeClient(" renamed ");
  assert.deepEqual(await store.listClients(), []);
});

test("Saving accounts preserves earlier entries and recovers from conflicts", async (t) => {
  const { directory, store, file } = await fixture(t);
  for (let i = 0; i < 8; i++) await new ConfigStore({ directory }).saveClient(account(`client-${i}`));
  assert.equal((await store.listClients()).length, 8);
  const before = await readFile(file, "utf8");
  await assert.rejects(store.saveClient(account("client-0")), /already exists/);
  await assert.rejects(store.saveClient(account("client-0"), "client-1"), /already exists/);
  await assert.rejects(store.saveClient(account(), "missing"), /not found/);
  await assert.rejects(store.removeClient("missing"), /not found/);
  assert.equal(await readFile(file, "utf8"), before);
  await store.saveClient(account());
  assert.equal((await store.listClients()).length, 9);
});

/** 覆盖不能持久化的账号输入，确保失败发生在创建文件之前。 */
for (const [label, patch] of Object.entries({
  blankName: { name: " " },
  longName: { name: "a".repeat(101) },
  blankUsername: { username: " " },
  blankPassword: { appPassword: " " },
  unsupportedProtocol: { siteUrl: "ftp://example.test" },
  embeddedCredentials: { siteUrl: "https://user:secret@example.test" },
  queryString: { siteUrl: "https://example.test/?token=secret" },
})) {
  test(`Invalid accounts leave files untouched: ${label}`, async (t) => {
    const { directory, store } = await fixture(t);
    await assert.rejects(store.saveClient({ ...account(), ...patch }));
    assert.deepEqual(await readdir(directory), []);
  });
}

/** 覆盖文件完整性错误，验证失败不会偷偷初始化或覆盖用户数据。 */
for (const corruption of [
  "json",
  "duplicate",
  "ciphertext",
  "rename",
  "missing-key",
  "wrong-key",
  "short-key",
  "unknown-field",
] as const) {
  test(`Corrupt account files remain unchanged: ${corruption}`, async (t) => {
    const { store, file, key } = await fixture(t);
    await store.saveClient(account());
    const data = JSON.parse(await readFile(file, "utf8"));
    if (corruption === "duplicate") data.accounts.push(data.accounts[0]);
    if (corruption === "ciphertext") data.accounts[0].app_password.tag = "00".repeat(16);
    if (corruption === "rename") data.accounts[0].name = "renamed";
    if (corruption === "unknown-field") data.accounts[0].unexpected_field = data.accounts[0].app_password;
    await writeFile(file, corruption === "json" ? "{broken" : JSON.stringify(data));
    if (corruption === "missing-key") await unlink(key);
    if (corruption === "wrong-key") await writeFile(key, Buffer.alloc(32));
    if (corruption === "short-key") await writeFile(key, Buffer.alloc(4));
    const before = await readFile(file, "utf8");
    await assert.rejects(store.getClient(corruption === "rename" ? "renamed" : "demo"));
    assert.equal(await readFile(file, "utf8"), before);
  });
}

test("Saving snapshots the input before asynchronous writes", async (t) => {
  const { store } = await fixture(t);
  const input = account();
  const saved = store.saveClient(input);
  input.name = "changed";
  input.appPassword = "changed";
  await saved;
  assert.deepEqual(await store.getClient("demo"), account());
});

test("New clients reload credentials while existing clients retain their identity for batches", async (t) => {
  const { store, directory } = await fixture(t);
  await store.saveClient(account());
  const first = await WordPressClient.fromSaved({ client: "demo" }, { accountDirectory: directory });
  await store.saveClient({ ...account(), siteUrl: "https://example.test/new", appPassword: "updated" }, "demo");
  const client = await WordPressClient.fromSaved(
    { client: " demo " },
    {
      accountDirectory: directory,
      /** 检查从文件加载的认证与批量请求地址。 */
      fetchImpl: async (url, init) => {
        assert.equal(String(url), "https://example.test/new/wp-json/batch/v1");
        assert.equal(
          new Headers(init?.headers).get("authorization"),
          `Basic ${Buffer.from("editor:updated").toString("base64")}`,
        );
        return Response.json({ responses: [{ status: 200, headers: {}, body: { id: 7 } }] });
      },
    },
  );
  assert.equal(first.siteUrl, account().siteUrl);
  assert.equal(client.name, "demo");
  assert.equal((await client.batch([{ id: "read", request: { method: "GET", path: "wp/v2/posts/7" } }])).succeeded, 1);
  await assert.rejects(
    WordPressClient.fromSaved({ client: "demo", siteUrl: "https://other.test" }, { accountDirectory: directory }),
    /same origin/,
  );
  await assert.rejects(WordPressClient.fromSaved({ client: "missing" }, { accountDirectory: directory }), /not found/);
  assert.deepEqual(await queryStoredClients({ operation: "get", name: "demo" }, { accountDirectory: directory }), {
    name: "demo",
    siteUrl: client.siteUrl,
  });
  await assert.rejects(
    queryStoredClients({ operation: "list", name: "demo" }, { accountDirectory: directory }),
    /does not accept/,
  );
});

test("Account operations ignore stale locks and leave lock files untouched", async (t) => {
  const { store, directory, file, key } = await fixture(t);
  const lock = join(directory, "accounts.lock");
  await writeFile(lock, "legacy-lock");
  await store.saveClient(account());
  const original = await Promise.all([readFile(file), readFile(key)]);
  assert.deepEqual(await store.getClient("demo"), account());
  assert.equal((await store.listClients()).length, 1);
  assert.equal((await store.listClientsForConfiguration()).length, 1);
  assert.deepEqual(await Promise.all([readFile(file), readFile(key)]), original);
  await store.removeClient("demo");
  assert.equal(await readFile(lock, "utf8"), "legacy-lock");
  await unlink(lock);
  await store.listClients();
  assert.deepEqual(await readdir(directory), ["accounts.json", "accounts.key"]);
});
