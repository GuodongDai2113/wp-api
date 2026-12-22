import assert from "node:assert/strict";
import test from "node:test";
import { menus } from "../../services/index.js";
import { site, page, body } from "./helpers.js";

/** 含原生布尔字段的菜单。 */
const menu = { id: 4, name: "Top", locations: ["top"], auto_add: false };
/** 同时用于创建、更新和删除回执的站点菜单项。 */
const item = {
  id: 8,
  menus: 4,
  parent: 0,
  object_id: 2,
  menu_order: 1,
  title: { raw: "首页" },
  url: "/",
  attr_title: "Home",
};

test("菜单目录仅在显式请求时读取主题位置", async (t) => {
  const locations = { top: { name: "top", menu: 4 } };
  const { client, calls } = site(t, page([menu]), page([menu]), locations);
  const plain = await menus.listMenus(client, {});
  assert.deepEqual(plain.menus, [{ id: 4, name: "Top", locations: ["top"] }]);
  assert.ok(!("locations" in plain));
  assert.deepEqual((await menus.listMenus(client, { includeLocations: true })).locations, locations);
  assert.deepEqual(
    calls.map((c) => c.route),
    ["/wp/v2/menus", "/wp/v2/menus", "/wp/v2/menu-locations"],
  );
});

test("跨页菜单树关联父子节点、保留草稿并优先使用原始标题", async (t) => {
  const child = { id: 9, parent: 8, title: { rendered: "新闻" }, status: "draft", url: "/news" };
  const { client, calls } = site(t, menu, page([child], 2, 2), page([item], 2, 2));
  const result = await menus.getMenu(client, { id: 4 });
  assert.deepEqual(result.items, [
    {
      id: 8,
      title: "首页",
      url: "/",
      children: [{ id: 9, title: "新闻", status: "draft", url: "/news", children: [] }],
    },
  ]);
  assert.equal(calls[2].url.searchParams.get("page"), "2");
  assert.equal(calls[1].url.searchParams.get("menus"), "4");
});

test("菜单树拒绝孤立节点和父级循环", async (t) => {
  const { client } = site(t, menu, page([{ ...item, parent: 77 }]), menu, page([{ ...item, parent: 8 }]));
  await assert.rejects(menus.getMenu(client, { id: 4 }), /missing parent/);
  await assert.rejects(menus.getMenu(client, { id: 4 }), /cycle/);
});

test("菜单位置通过校验后提交，自动添加开关保留 false", async (t) => {
  const { client, calls } = site(t, { top: { menu: 0 } }, menu, menu);
  assert.deepEqual(await menus.createMenu(client, { data: { name: "Top", locations: ["top"], autoAdd: false } }), menu);
  assert.deepEqual(body(calls[1]), { name: "Top", locations: ["top"], auto_add: false });
  assert.deepEqual(await menus.updateMenu(client, { id: 4, data: { autoAdd: false } }), menu);
  assert.deepEqual(body(calls[2]), { auto_add: false });
});

test("菜单项常规写入与扩展元数据写入保持同一响应格式", async (t) => {
  const { client, calls } = site(t, item, item, item);
  assert.deepEqual(
    await menus.createMenuItem(client, { data: { menuId: 4, title: "首页", url: "/", menuOrder: 1 } }),
    item,
  );
  assert.equal(body(calls[0]).menus, 4);
  assert.equal(body(calls[0]).menu_order, 1);
  assert.deepEqual(await menus.updateMenuItem(client, { id: 8, data: { meta: { visible: false } } }), item);
  assert.deepEqual(body(calls[1]), { meta: { visible: false } });
  assert.deepEqual(await menus.queryMenus(client, { operation: "item", id: 8, detail: "full" }), item);
});

test("创建含元数据的菜单项时由 SDK 核对父级归属并一次提交", async (t) => {
  const meta = { visible: false, options: { color: "" } };
  const saved = { ...item, parent: 6, meta };
  const { client, calls } = site(t, { id: 6, menus: 4, parent: 0 }, saved, { id: 7, menus: 5, parent: 0 });
  const data = { menuId: 4, title: "首页", url: "/", parent: 6, menuOrder: 1, meta };
  assert.deepEqual(await menus.createMenuItem(client, { data }), saved);
  assert.deepEqual(body(calls[1]), { menus: 4, title: "首页", url: "/", parent: 6, menu_order: 1, meta });
  await assert.rejects(menus.createMenuItem(client, { data: { ...data, parent: 7 } }), /another menu/);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["GET", "POST", "GET"],
  );
});

test("菜单和菜单项永久删除均校验快照，缺少删除标记时拒绝确认", async (t) => {
  const { client } = site(t, { deleted: true, previous: item }, { deleted: true, previous: menu }, { id: 4 });
  assert.deepEqual(await menus.deleteMenuItem(client, { id: 8 }), { deleted: true, previous: item });
  assert.deepEqual(await menus.deleteMenu(client, { id: 4 }), { deleted: true, previous: menu });
  await assert.rejects(menus.deleteMenu(client, { id: 4 }), /Deletion not confirmed/);
});

test("菜单批量创建和删除保留来源编号、目标类型和未确认结果", async (t) => {
  const { client } = site(
    t,
    { responses: [{ status: 201, body: { id: 9 } }] },
    {
      responses: [
        { status: 200, body: { deleted: true, previous: { id: 8 } } },
        { status: 200, body: { id: 12 } },
      ],
    },
  );
  const created = await menus.createMenus(client, { target: "menu", items: [{ id: 7, data: { name: "导航" } }] });
  assert.ok(created && typeof created === "object" && "items" in created && "item" in created);
  assert.equal(created.item, false);
  assert.deepEqual(created.items, [{ index: 0, sourceId: 7, id: 9, success: true }]);
  const deleted = await menus.deleteMenus(client, { target: "item", ids: [8, 12] });
  assert.ok(deleted && typeof deleted === "object" && "items" in deleted && "item" in deleted);
  assert.equal(deleted.item, true);
  assert.deepEqual(deleted.items, [
    { index: 0, id: 8, success: true },
    { index: 1, id: 12, success: null, state: "unknown" },
  ]);
});
