import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import mysql, { type Pool } from "mysql2/promise";
import { ConfigStore } from "../../connections/store.js";
import { loadProjectEnvironment, readProjectPackageVersion, resolveProjectRoot } from "../../config/project.js";
import { loadEnvironmentConfig } from "../../config/environment.js";
import { resolveWordPressConnection } from "../../connections/registry.js";

/** 完全隔离真实数据库的测试环境配置。 */
const environment = Object.freeze({
  WP_API_DB_HOST: "database.test", WP_API_DB_PORT: "3307", WP_API_DB_NAME: "test_connections",
  WP_API_DB_USER: "tester", WP_API_DB_PASSWORD: "db-secret", WP_API_RETRY_ATTEMPTS: "0"
});

/** 构造可观察 SQL 和事务生命周期的连接池替身，仅用于测试。 */
function databaseFixture() {
  const calls: string[] = [];
  const row = { name: "demo", domain: "https://example.test/site", wp_user: "wp-user", app_password: "wp-secret", chufan_password: "sign-secret" };
  const state = { conflict: false, failWrite: false, missing: false, renameSourceMissing: false, failInitialize: false };
  const transaction = {
    /** 记录事务启动。 */
    async beginTransaction() { calls.push("begin"); },
    /** 返回受锁保护的重命名冲突查询。 */
    async query(sql: string) { calls.push(sql); return [state.conflict ? [{ name: "occupied" }] : [], []]; },
    /** 记录写入并按测试条件模拟 SQL 失败。 */
    async execute(sql: string) {
      calls.push(sql);
      if (state.failWrite) throw new Error("write failed");
      return [{ affectedRows: sql.startsWith("DELETE") && state.renameSourceMissing ? 0 : 1 }, []];
    },
    /** 记录事务提交。 */
    async commit() { calls.push("commit"); },
    /** 记录事务回滚。 */
    async rollback() { calls.push("rollback"); },
    /** 记录连接归还。 */
    release() { calls.push("release"); }
  };
  const implementation = {
    /** 模拟建表与数据库列表、单条查询。 */
    async query(sql: string) {
      calls.push(sql);
      if (sql.startsWith("CREATE")) {
        if (state.failInitialize) throw new Error("database offline");
        return [{}, []];
      }
      return [state.missing ? [] : [row], []];
    },
    /** 模拟参数化删除结果。 */
    async execute(sql: string, values: unknown[]) { calls.push(sql); assert.equal(values[0], "demo"); return [{ affectedRows: state.missing ? 0 : 1 }, []]; },
    /** 分配事务连接。 */
    async getConnection() { return transaction; },
    /** 记录连接池关闭。 */
    async end() { calls.push("end"); }
  };
  return { pool: implementation as unknown as Pool, state, calls };
}

test("项目 .env 支持注释、带井号密码与进程覆盖，统一提供通信配置", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-env-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, ".env");
  await writeFile(file, '# 配置\nWP_API_DB_PASSWORD="secret # value"\nWP_API_REQUEST_TIMEOUT_MS=4500\nWP_API_DEBUG=true\n');
  const loaded = loadProjectEnvironment(file, { WP_API_REQUEST_TIMEOUT_MS: "1200", WP_API_DEBUG: undefined });
  assert.equal(loaded.WP_API_DB_PASSWORD, "secret # value");
  assert.equal(loadEnvironmentConfig(loaded).requestTimeoutMs, 1200);
  assert.equal(loadEnvironmentConfig(loaded).debug, true);
  assert.ok(Object.isFrozen(loaded));
  assert.equal(resolveProjectRoot(), resolve("."));
  assert.match(readProjectPackageVersion(), /^\d+\.\d+\.\d+(?:[-+].+)?$/);
  assert.deepEqual(loadProjectEnvironment(join(directory, "missing.env"), { WP_API_DB_HOST: "env-only.test" }), { WP_API_DB_HOST: "env-only.test" });
});

test("数据库是唯一存储，旧文件选项不会改变并发初始化与安全摘要", async (t) => {
  const fixture = databaseFixture();
  const factory = t.mock.method(mysql, "createPool", () => fixture.pool);
  const store = new ConfigStore({ environment: { ...environment, WP_API_CONFIG_DIR: "obsolete", WP_API_DB_CONFIG: "obsolete.json" } });
  t.after(() => store.close());
  const [list, detail] = await Promise.all([store.listClients(), store.getClient("demo")]);
  assert.deepEqual(list, [{ name: "demo", siteUrl: "https://example.test/site" }]);
  assert.equal(detail?.appPassword, "wp-secret");
  const configured = await store.listClientsForConfiguration();
  assert.deepEqual(configured, [{ ...list[0], username: "wp-user", passwordSet: true, chufanPasswordSet: true }]);
  assert.equal(factory.mock.callCount(), 1);
  assert.equal(fixture.calls.filter((sql) => sql.startsWith("CREATE")).length, 1);
  assert.doesNotMatch(JSON.stringify(configured), /wp-secret|sign-secret/);
});

test("数据库重命名提交、冲突回滚和删除未命中行为保持稳定", async (t) => {
  const fixture = databaseFixture();
  t.mock.method(mysql, "createPool", () => fixture.pool);
  const store = new ConfigStore({ environment });
  t.after(() => store.close());
  const client = { name: "renamed", siteUrl: "https://example.test", username: "user", appPassword: "app", chufanPassword: "sign" };
  assert.deepEqual(await store.saveClient(client, "demo"), { name: "renamed", siteUrl: "https://example.test" });
  assert.ok(fixture.calls.includes("commit"));
  assert.equal(fixture.calls.at(-1), "release");
  fixture.state.conflict = true;
  await assert.rejects(store.saveClient(client, "demo"), /already exists/);
  assert.deepEqual(fixture.calls.slice(-2), ["rollback", "release"]);
  fixture.state.conflict = false;
  fixture.state.renameSourceMissing = true;
  await assert.rejects(store.saveClient(client, "missing"), /not found/);
  assert.deepEqual(fixture.calls.slice(-2), ["rollback", "release"]);
  fixture.state.renameSourceMissing = false;
  fixture.state.failWrite = true;
  await assert.rejects(store.saveClient(client), /write failed/);
  assert.deepEqual(fixture.calls.slice(-2), ["rollback", "release"]);
  await store.removeClient("demo");
  fixture.state.missing = true;
  assert.equal(await store.getClient("demo"), null);
  await assert.rejects(store.removeClient("demo"), /not found/);
});

test("数据库配置缺失或初始化失败时明确报错并释放连接池，不回退文件", async (t) => {
  const fixture = databaseFixture();
  const factory = t.mock.method(mysql, "createPool", () => fixture.pool);
  await assert.rejects(new ConfigStore({ environment: {} }).listClients(), /configuration/);
  assert.equal(factory.mock.callCount(), 0);
  fixture.state.failInitialize = true;
  const store = new ConfigStore({ environment });
  await assert.rejects(store.listClients(), /could not be initialized/);
  await store.close();
  assert.equal(fixture.calls.filter((call) => call === "end").length, 1);
});

test("顶层连接模块将数据库凭据交给 core 并关闭临时连接池", async (t) => {
  const fixture = databaseFixture();
  t.mock.method(mysql, "createPool", () => fixture.pool);
  const connection = await resolveWordPressConnection({ client: "demo" }, { environment,
    /** 检查生成的 core 请求，不接触真实 WordPress。 */
    fetchImpl: async (url, init) => {
      assert.equal(String(url), "https://example.test/site/wp-json/wp/v2/users/me");
      assert.equal(new Headers(init?.headers).get("Authorization"), `Basic ${Buffer.from("wp-user:wp-secret").toString("base64")}`);
      return new Response('{"id":1}', { headers: { "Content-Type": "application/json" } });
    }
  });
  assert.equal(fixture.calls.at(-1), "end");
  assert.equal(connection.chufanPassword, "sign-secret");
  assert.deepEqual((await connection.client.request({ method: "GET", path: "wp/v2/users/me" })).data, { id: 1 });
});
