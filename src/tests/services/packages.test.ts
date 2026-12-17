import assert from "node:assert/strict";
import test from "node:test";
import { packages } from "../../services/index.js";
import { site } from "./helpers.js";

test("插件筛选由 SDK 执行，服务按完整结果分页", async (t) => {
  const { client, calls } = site(t, [{ plugin: "a" }, { plugin: "b" }, { plugin: "c" }]);
  const result = await packages.queryPackages(client, {
    packageType: "plugin",
    operation: "list",
    search: "abc",
    status: "active",
    page: 2,
    perPage: 2,
  });
  assert.deepEqual(result, { items: [{ plugin: "c" }], pagination: { total: 3, totalPages: 2 } });
  assert.equal(calls[0].route, "/wp/v2/plugins");
  const params = calls[0].url.searchParams;
  assert.equal(params.get("search"), "abc");
  assert.equal(params.get("status[]"), "active");
  assert.ok(!params.has("page") && !params.has("per_page"));
});
test("主题列表忽略插件搜索，空集合没有虚构的分页", async (t) => {
  const { client, calls } = site(t, []);
  assert.deepEqual(await packages.listPackages(client, { packageType: "theme", search: "ignored" }), {
    items: [],
    pagination: { total: 0, totalPages: 0 },
  });
  assert.equal(calls[0].url.searchParams.has("search"), false);
});
test("插件和主题分别按入口标识和样式表目录读取", async (t) => {
  const { client, calls } = site(t, { plugin: "x/y" }, { stylesheet: "demo" });
  await packages.getPackage(client, { packageType: "plugin", package: "x/y" });
  await packages.getPackage(client, { packageType: "theme", package: "demo" });
  assert.deepEqual(
    calls.map((c) => c.route),
    ["/wp/v2/plugins/x/y", "/wp/v2/themes/demo"],
  );
});
test("非法标识与详情分页在请求前被拒绝", async (t) => {
  const { client } = site(t);
  await assert.rejects(packages.getPackage(client, { packageType: "theme", package: "../admin" }), /safe/);
  await assert.rejects(
    packages.queryPackages(client, { operation: "get", packageType: "plugin", package: "a", page: 2 }),
    /pagination/,
  );
});
