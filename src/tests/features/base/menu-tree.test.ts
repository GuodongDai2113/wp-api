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
  assert.equal(result.items[0].children[0].title, "Contact us");
  assert.equal(JSON.stringify(result).includes("Redundant"), false);
  assert.ok(mock.requests.every(({ url }) => url.searchParams.has("_fields")));
  const found = (await executeWpApiTool("wp_menu_query", { ...input, find: { text: "Contact" } }, context)) as {
    total: number;
  };
  assert.equal(found.total, 1);
});

test("Menu pagination limits menus while retaining complete trees", async () => {
  const mock = mockClient(({ url }) =>
    url.pathname.endsWith("/menus")
      ? jsonResponse([{ id: 7, name: "Main navigation", meta: "Redundant" }], 200, [2, 2])
      : jsonResponse([], 200, [0, 0]),
  );
  const result = await listMenus(mock.client, { page: 2, perPage: 1 });
  assert.deepEqual(result, {
    menus: [{ menu: { id: 7, name: "Main navigation" }, items: [] }],
    pagination: { total: 2, totalPages: 2 },
  });
  assert.equal(mock.requests[0].url.searchParams.get("page"), "2");
  assert.equal(mock.requests[1].url.searchParams.get("page"), "1");
  assert.equal(mock.requests[1].url.searchParams.get("per_page"), "100");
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
