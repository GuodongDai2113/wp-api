import assert from "node:assert/strict";
import test from "node:test";
import { settings } from "../../services/index.js";
import { site, body } from "./helpers.js";

test("设置读写保留原生字段、自定义字段和显式空值", async (t) => {
  const data = {
    posts_per_page: 10,
    site_logo: 0,
    use_smilies: false,
    description: "",
    custom: { items: [], value: null },
    other: null,
  };
  const saved = { ...data, posts_per_page: 20 };
  const { client, calls } = site(t, data, saved);
  assert.deepEqual(await settings.querySettings(client), data);
  assert.deepEqual(await settings.updateSettings(client, { data }), saved);
  assert.deepEqual(body(calls[1]), data);
  assert.deepEqual(
    calls.map((c) => [c.method, c.route]),
    [
      ["GET", "/wp/v2/settings"],
      ["POST", "/wp/v2/settings"],
    ],
  );
  assert.ok(calls.every((c) => c.authenticated));
});

test("空设置更新不发送请求", async (t) => {
  const { client } = site(t);
  await assert.rejects(settings.updateSettings(client, { data: {} }), /non-empty/);
});

test("权限错误保留站点消息，更新失败不重发", async (t) => {
  const { client } = site(
    t,
    Response.json({ code: "rest_forbidden", message: "Denied", data: { status: 403 } }, { status: 403 }),
  );
  await assert.rejects(settings.updateSettings(client, { data: { title: "New" } }), /Denied/);
});
