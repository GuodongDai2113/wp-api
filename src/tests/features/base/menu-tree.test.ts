import test from "node:test";
import assert from "node:assert/strict";
import { buildMenuTree } from "../../../features/base/menus/tree.js";
import { getMenu, listMenus, queryMenus } from "../../../features/base/menus/service.js";
import { executeWpApiTool } from "../../../mcp/index.js";
import { mockClient, jsonResponse } from "../helpers.js";

test("Menu trees preserve hierarchy, sibling order and editable IDs in compact output", () => {
  const items = [
    { id: 3, parent: 1, menu_order: 3, title: { raw: "Child" }, url: "/child", meta: { large: "Redundant" } },
    { id: 2, parent: 0, menu_order: 1, title: { rendered: "First" }, status: "draft" },
    { id: 1, parent: 0, menu_order: 2, title: "Parent", status: "publish" },
  ];
  assert.deepEqual(buildMenuTree(items), [
    { id: 2, title: "First", url: "", status: "draft", children: [] },
    { id: 1, title: "Parent", url: "", children: [{ id: 3, title: "Child", url: "/child", children: [] }] },
  ]);
  assert.deepEqual(
    items.map((item) => item.id),
    [3, 2, 1],
  );
  assert.deepEqual(buildMenuTree([]), []);
  for (const rows of [
    [{ id: 1 }, { id: 1 }],
    [{ id: 1, parent: 9 }],
    [{ id: 1, parent: 1 }],
    [
      { id: 1, parent: 2 },
      { id: 2, parent: 1 },
    ],
  ])
    assert.throws(() => buildMenuTree(rows), /duplicate|missing|cycle/);
});

test("Menu trees link pages, stay compact in both modes and support title searches", async () => {
  const mock = mockClient(({ url }) => {
    if (url.pathname.endsWith("/menus/7"))
      return jsonResponse({ id: 7, name: "Main navigation", locations: ["primary"], description: "Redundant" });
    const rows =
      url.searchParams.get("page") === "1"
        ? [{ id: 2, parent: 1, menu_order: 1, title: { raw: "Contact us" }, meta: { large: "Redundant" } }]
        : [{ id: 1, parent: 0, menu_order: 2, title: { raw: "Home" } }];
    return jsonResponse(rows, 200, [2, 2]);
  });
  const context = { resolveClientImpl: async () => mock.client };
  const input = { operation: "get", id: 7 };
  const overview = await executeWpApiTool("wp_menu_query", input, context);
  assert.deepEqual(await executeWpApiTool("wp_menu_query", { ...input, detail: "full" }, context), overview);
  const result = overview as Awaited<ReturnType<typeof getMenu>>;
  assert.deepEqual(result.menu, { id: 7, name: "Main navigation", locations: ["primary"] });
  assert.deepEqual(mock.requests[1].url.searchParams.getAll("status[]"), ["publish", "draft"]);
  assert.equal(result.items[0].children[0].title, "Contact us");
  assert.equal(JSON.stringify(result).includes("Redundant"), false);
  assert.ok(mock.requests.every(({ url }) => url.searchParams.has("_fields")));
  const found = (await executeWpApiTool("wp_menu_query", { ...input, find: { text: "Contact" } }, context)) as {
    total: number;
  };
  assert.equal(found.total, 1);
});

test("Menu directory uses one request without reading trees", async () => {
  const mock = mockClient(({ url }) =>
    url.pathname.endsWith("/menus")
      ? jsonResponse([{ id: 7, name: "Main navigation", meta: "Redundant" }], 200, [2, 2])
      : jsonResponse([], 200, [0, 0]),
  );
  const result = await listMenus(mock.client, { page: 2, perPage: 1 });
  assert.deepEqual(result, {
    menus: [{ id: 7, name: "Main navigation" }],
    pagination: { total: 2, totalPages: 2 },
  });
  assert.equal(mock.requests[0].url.searchParams.get("page"), "2");
  assert.equal(mock.requests.length, 1);
});

test("Incomplete trees and obsolete parameters fail validation", async () => {
  for (const changed of [false, true]) {
    const mock = mockClient(({ url }) =>
      url.pathname.endsWith("/menus/7")
        ? jsonResponse({ id: 7 })
        : jsonResponse([], 200, changed && url.searchParams.get("page") === "2" ? [3, 2] : [2, 2]),
    );
    await assert.rejects(getMenu(mock.client, { id: 7 }), /Incomplete|changed/);
  }
  const mock = mockClient(() => {
    throw new Error("Unexpected remote request");
  });
  await assert.rejects(queryMenus(mock.client, { operation: "get", id: 7, page: 1 }), /pagination/);
  await assert.rejects(queryMenus(mock.client, { operation: "get", id: 7, itemId: 2 } as never), /no longer supported/);
  assert.equal(mock.requests.length, 0);
});

/** 验证独立查询的字段投影、完整详情和位置读取均只访问目标路由。 */
test("Menu item and location queries select their own routes and respect detail", async () => {
  const mock = mockClient(({ url }) =>
    jsonResponse(url.pathname.endsWith("/menu-locations") ? { primary: { menu: 3 } } : { id: 7, menus: 3 }),
  );
  const context = { resolveClientImpl: async () => mock.client };
  await executeWpApiTool("wp_menu_query", { operation: "item", id: 7 }, context);
  assert.match(mock.requests[0].url.pathname, /menu-items\/7$/);
  assert.match(mock.requests[0].url.searchParams.get("_fields")!, /object_id/);
  await executeWpApiTool("wp_menu_query", { operation: "item", id: 7, detail: "full" }, context);
  assert.equal(mock.requests[1].url.searchParams.has("_fields"), false);
  assert.deepEqual(await executeWpApiTool("wp_menu_query", { operation: "locations" }, context), {
    locations: { primary: { menu: 3 } },
  });
  for (const input of [{ operation: "locations", id: 7 }, { operation: "item" }, { operation: "item", id: 7, page: 1 }])
    await assert.rejects(executeWpApiTool("wp_menu_query", input, context));
  assert.equal(mock.requests.length, 3);
});

/** 目标不明确、字段错配、重复位置和局部循环都应在访问远端之前失败。 */
test("Menu mutations reject ambiguous targets, wrong fields and conflicting assignments", async () => {
  const mock = mockClient(() => jsonResponse({ id: 7 }));
  const context = { resolveClientImpl: async () => mock.client };
  for (const input of [
    { item: true, id: 7, data: { title: "old" } },
    { target: "menu", id: 7, data: { title: "ignored", description: "changed" } },
    { target: "item", id: 7, data: { name: "ignored", description: "changed" } },
    { target: "menu", ids: [7, 8], data: { locations: ["primary"] } },
    {
      target: "menu",
      items: [
        { id: 7, data: { locations: ["primary"] } },
        { id: 8, data: { locations: ["footer", "primary"] } },
      ],
    },
    { target: "item", id: 7, data: { parent: 7 } },
    {
      target: "item",
      items: [
        { id: 7, data: { parent: 8 } },
        { id: 8, data: { parent: 7 } },
      ],
    },
  ])
    await assert.rejects(executeWpApiTool("wp_menu_upsert", { operation: "update", ...input }, context));
  for (const input of [{ target: "item", id: 7, ids: [8] }, { target: "item", ids: [7], force: false }, { id: 7 }])
    await assert.rejects(executeWpApiTool("wp_menu_delete", input, context));
  assert.equal(mock.requests.length, 0);
  await executeWpApiTool("wp_menu_delete", { target: "item", id: 7 }, context);
  assert.equal(mock.requests[0].url.searchParams.get("force"), "true");
});

/** 通过真实的请求序列核查已有层级、跨菜单移动和合法的同菜单调整。 */
test("Menu moves check existing ancestors and children before writing", async () => {
  const mock = mockClient(({ url, init }) => {
    if (init.method === "POST") return jsonResponse({ id: 8 });
    if (url.searchParams.has("include[]"))
      return jsonResponse(url.searchParams.getAll("include[]").map((id) => ({ id: Number(id), menus: 1 })));
    const rows =
      url.searchParams.get("menus") === "1"
        ? [
            { id: 7, parent: 0 },
            { id: 8, parent: 7 },
            { id: 9, parent: 0 },
          ]
        : [{ id: 10, parent: 0 }];
    return jsonResponse(rows, 200, [rows.length, 1]);
  });
  /** 调用菜单项更新并保留模拟请求，便于确认失败时没有写入。 */
  function move(id: number, data: Record<string, number>) {
    return executeWpApiTool(
      "wp_menu_upsert",
      { operation: "update", target: "item", id, data },
      { resolveClientImpl: async () => mock.client },
    );
  }
  await assert.rejects(move(7, { parent: 8 }), /cycle/);
  await assert.rejects(move(7, { menuId: 2 }), /same menu/);
  await assert.rejects(move(8, { menuId: 2 }), /same menu/);
  assert.ok(mock.requests.every((r) => r.init.method === "GET"));
  await move(8, { parent: 9 });
  await move(8, { parent: 10, menuId: 2 });
  assert.equal(mock.requests.filter((r) => r.init.method === "POST").length, 2);
});
