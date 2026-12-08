import test from "node:test";
import assert from "node:assert/strict";
import { buildMenuTree } from "../../features/menus/tree.js";
import { getMenu, listMenus, queryMenus } from "../../features/menus/service.js";
import { executeWpApiTool } from "../../mcp/router.js";
import { mockClient, jsonResponse } from "./helpers.js";

test("菜单树按层级和同级顺序组装，保留编辑 ID 并省略实体细节", () => {
  const items = [
    { id: 3, parent: 1, menu_order: 3, title: { raw: "子项" }, url: "/child", meta: { large: "冗余" } },
    { id: 2, parent: 0, menu_order: 1, title: { rendered: "首项" }, status: "draft" },
    { id: 1, parent: 0, menu_order: 2, title: "父项", status: "publish" }
  ];
  assert.deepEqual(buildMenuTree(items), [
    { id: 2, title: "首项", url: "", status: "draft", children: [] },
    { id: 1, title: "父项", url: "", children: [{ id: 3, title: "子项", url: "/child", children: [] }] }
  ]);
  assert.deepEqual(items.map((item) => item.id), [3, 2, 1]);
  assert.deepEqual(buildMenuTree([]), []);
  for (const rows of [
    [{ id: 1 }, { id: 1 }], [{ id: 1, parent: 9 }], [{ id: 1, parent: 1 }],
    [{ id: 1, parent: 2 }, { id: 2, parent: 1 }]
  ]) assert.throws(() => buildMenuTree(rows), /duplicate|missing|cycle/);
});

test("自动跨页关联父子项，概览和 full 都返回精简树，find 搜索树标题", async () => {
  const mock = mockClient(({ url }) => {
    if (url.pathname.endsWith("/menus/7")) return jsonResponse({ id: 7, name: "主导航", locations: ["primary"], description: "冗余" });
    const rows = url.searchParams.get("page") === "1"
      ? [{ id: 2, parent: 1, menu_order: 1, title: { raw: "联系我们" }, meta: { large: "冗余" } }]
      : [{ id: 1, parent: 0, menu_order: 2, title: { raw: "首页" } }];
    return jsonResponse(rows, 200, [2, 2]);
  });
  const context = { resolveConnectionImpl: async () => ({ client: mock.client, siteUrl: "https://example.test", chufanPassword: "" }) };
  const input = { operation: "get", id: 7 };
  const overview = await executeWpApiTool("wp_menu_query", input, context);
  assert.deepEqual(await executeWpApiTool("wp_menu_query", { ...input, detail: "full" }, context), overview);
  const result = overview as Awaited<ReturnType<typeof getMenu>>;
  assert.deepEqual(result.menu, { id: 7, name: "主导航", locations: ["primary"] });
  assert.equal(result.items[0].children[0].title, "联系我们");
  assert.equal(JSON.stringify(result).includes("冗余"), false);
  assert.ok(mock.requests.every(({ url }) => url.searchParams.has("_fields")));
  const found = await executeWpApiTool("wp_menu_query", { ...input, find: { text: "联系" } }, context) as { total: number };
  assert.equal(found.total, 1);
});

test("菜单列表分页只限制菜单数量，每个菜单附带完整树", async () => {
  const mock = mockClient(({ url }) => url.pathname.endsWith("/menus")
    ? jsonResponse([{ id: 7, name: "主导航", meta: "冗余" }], 200, [2, 2])
    : jsonResponse([], 200, [0, 0]));
  const result = await listMenus(mock.client, { page: 2, perPage: 1 });
  assert.deepEqual(result, { menus: [{ menu: { id: 7, name: "主导航" }, items: [] }], pagination: { total: 2, totalPages: 2 } });
  assert.equal(mock.requests[0].url.searchParams.get("page"), "2");
  assert.equal(mock.requests[1].url.searchParams.get("page"), "1");
  assert.equal(mock.requests[1].url.searchParams.get("per_page"), "100");
});

test("分页变动或缺项拒绝交付完整树，旧参数在请求前报错", async () => {
  for (const changed of [false, true]) {
    const mock = mockClient(({ url }) => url.pathname.endsWith("/menus/7") ? jsonResponse({ id: 7 })
      : jsonResponse([], 200, changed && url.searchParams.get("page") === "2" ? [3, 2] : [2, 2]));
    await assert.rejects(getMenu(mock.client, { id: 7 }), /Incomplete|changed/);
  }
  const mock = mockClient(() => { throw new Error("不应请求远端"); });
  await assert.rejects(queryMenus(mock.client, { operation: "get", id: 7, page: 1 }), /pagination/);
  await assert.rejects(queryMenus(mock.client, { operation: "get", id: 7, itemId: 2 } as never), /no longer supported/);
  assert.equal(mock.requests.length, 0);
});
