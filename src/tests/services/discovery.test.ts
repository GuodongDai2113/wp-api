import assert from "node:assert/strict";
import test from "node:test";
import { schema, restApi } from "../../services/index.js";
import { site } from "./helpers.js";

test("匿名路由索引使用 GET，指定端点使用 OPTIONS 并返回实际请求地址", async (t) => {
  const { client, calls } = site(t, { namespaces: ["wp/v2"], routes: {} }, { schema: { title: "post" } });
  const root = await restApi.getApiRoute(client, { domain: "example.test", detail: "full" });
  const post = await restApi.getApiRoute(client, {
    client: "fixture",
    apiPath: "/wp-json/wp/v2/posts/",
    detail: "full",
  });
  assert.deepEqual(
    calls.map((c) => [c.method, c.authenticated]),
    [
      ["GET", false],
      ["OPTIONS", true],
    ],
  );
  assert.equal(root.url, calls[0].url.href);
  assert.equal(post.url, calls[1].url.href);
  assert.equal(calls[1].route, "/wp/v2/posts");
  assert.deepEqual(post.schema, { schema: { title: "post" } });
});

test("非法路由和字段组合在联网前被拒绝", async (t) => {
  const { client } = site(t);
  for (const apiPath of ["../posts", "posts?context=edit", "wp/v2/%2e%2e", "posts#fragment"]) {
    await assert.rejects(restApi.getApiRoute(client, { domain: "example.test", apiPath }), /safe unencoded/);
  }
  await assert.rejects(restApi.getApiRoute(client, { domain: "example.test", section: "fields" }), /specific apiPath/);
});

test("本地模式目录及分段查询可独立使用", () => {
  const summary = schema.queryWpSchema();
  assert.ok("schemas" in summary);
  assert.deepEqual(
    summary.schemas.map((s) => s.name),
    ["post", "page", "category", "tag", "menu", "settings", "media"],
  );
  for (const { name } of summary.schemas) {
    const full = schema.queryWpSchema({ schema: name, detail: "full" });
    assert.ok("writeShape" in full);
    assert.deepEqual(schema.queryWpSchema({ schema: name, section: "write" }), {
      name,
      section: "write",
      value: full.writeShape,
    });
  }
  assert.throws(() => schema.queryWpSchema({ section: "response" }), /requires/);
});
