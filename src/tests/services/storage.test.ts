import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAccountManager } from "../../accounts/manager.js";
import { createWordPressClient, resolveWordPressClient } from "../../accounts/index.js";
import { directory } from "./helpers.js";

const baseUrl = "https://sdk.invalid/blog";

/** 为每项测试创建独立的临时账号目录并在结束后清理。 */
async function storage(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { manager: createAccountManager({ directory }), file: join(directory, "accounts.json") };
}

const input = { name: "one", siteUrl: baseUrl, username: "editor", appPassword: "test-secret" };

test("直接使用 SDK 1.0.2 保存的账号和密钥，保留同源覆盖和请求回调", async (t) => {
  const accountDirectory = await directory(t);
  // 由旧版 SDK 使用虚构账号生成，固定样本可检出新旧读写逻辑同时变化的情况。
  const record = {
    name: "fixture",
    siteUrl: baseUrl,
    username: "editor",
    app_password: {
      nonce: "ed61b7ad0bbf1fa673277df7",
      ciphertext: "46646590ce3a93917c24d0",
      tag: "14c7097cf91f90258f31b8f0941b64c4",
    },
  };
  const file = join(accountDirectory, "accounts.json");
  const saved = JSON.stringify({ version: 1, accounts: [record] });
  await writeFile(file, saved);
  await writeFile(
    join(accountDirectory, "accounts.key"),
    Buffer.from("FDyB/oxg+M1dBP7hVTuidJNKqvOka5R5l0w1jv/m26E=", "base64"),
  );
  const events: string[] = [];
  const client = await resolveWordPressClient(
    { client: record.name, siteUrl: "https://sdk.invalid/site2" },
    {
      accountDirectory,
      hooks: {
        onRequest: (event) => events.push(event.method),
        onResponse: (event) => events.push(String(event.status)),
      },
      fetchImpl: async (url, init) => {
        assert.equal(new URL(String(url)).pathname, "/site2/wp-json/wp/v2/users/me");
        assert.equal(
          new Headers(init?.headers).get("authorization"),
          "Basic " + Buffer.from("editor:only-a-test").toString("base64"),
        );
        return Response.json({ id: 1 });
      },
    },
  );
  await client.request({ method: "GET", path: "wp/v2/users/me" });
  assert.deepEqual(events, ["GET", "200"]);
  assert.equal(await readFile(file, "utf8"), saved);
});

test("直接创建客户端时校验同源覆盖并传递请求总时限和取消信号", async () => {
  assert.throws(() => createWordPressClient(input, "https://other.invalid"), /same origin/);
  assert.throws(() => createWordPressClient(input, undefined, { totalTimeoutMs: 0 }), /total request timeout/);
  const client = createWordPressClient(input, undefined, {
    signal: AbortSignal.abort(new Error("Cancelled")),
    fetchImpl: async () => assert.fail("Unexpected request"),
  });
  await assert.rejects(client.request({ method: "GET", path: "wp/v2/posts" }), /Cancelled/);
});

test("concurrent writes retain both accounts and renames preserve encrypted credentials", async (t) => {
  const { manager: m, file } = await storage(t);
  assert.deepEqual(await m.list(), []);
  await Promise.all([m.create(input), m.create({ ...input, name: "two" })]);
  assert.deepEqual(
    (await m.list()).map((a) => a.name),
    ["one", "two"],
  );
  assert.ok(!(await readFile(file, "utf8")).includes(input.appPassword));
  await assert.rejects(m.create(input), /already exists/);
  await assert.rejects(m.update("one", { name: "two" }), /already exists/);
  await assert.rejects(m.update("one", { username: "new" }), /password/);
  await m.update("one", { name: "three" });
  assert.equal(await m.get("one"), null);
  const summary = await m.get("three");
  // @ts-expect-error 账号摘要禁止公开应用密码。
  assert.equal(summary?.appPassword, undefined);
  assert.deepEqual(summary, { name: "three", siteUrl: baseUrl, username: "editor" });
  await assert.rejects(m.createClient("three", { siteUrl: "https://other.invalid" }), /same origin/);
  let auth: string | null = null;
  const client = await m.createClient("three", {
    fetchImplementation: async (_, init) => {
      auth = new Headers(init?.headers).get("authorization");
      return Response.json({});
    },
  });
  await client.request({ method: "GET", path: "posts" });
  assert.equal(auth, "Basic " + Buffer.from("editor:test-secret").toString("base64"));
  await m.remove("three");
  await assert.rejects(m.createClient("three"), /not found/);
});

test("reject invalid changes without overwriting unreadable data", async (t) => {
  const { manager: m, file } = await storage(t);
  await assert.rejects(m.create({ ...input, name: "" }), TypeError);
  await assert.rejects(m.update("one", {}), TypeError);
  await assert.rejects(m.remove("missing"), /not found/);
  await writeFile(file, '{"version":2}');
  await assert.rejects(m.create(input), /format/);
  assert.equal(await readFile(file, "utf8"), '{"version":2}');
});
