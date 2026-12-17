import { menuItems } from "./controller.js";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { assertPositiveId } from "../../support/validation.js";
import type { MenuItemDataInput } from "./service.js";
import { readMenuTree } from "./tree.js";

/** 一次菜单项写入的层级信息，创建记录不使用导入文件中的来源编号。 */
interface Change {
  /** 已存在的菜单项编号，创建时为空。 */
  id?: number;
  /** 参与归属和父级校验的业务字段。 */
  data: MenuItemDataInput;
}

/** 菜单项在当前或预期菜单树中的位置。 */
interface Position {
  /** 所属菜单的分类项编号。 */
  menu: number;
  /** 直接父项编号，零表示位于根层。 */
  parent: number;
}

/** 逐条沿父链查找循环，允许局部输入的父链在当前集合之外结束。 */
function checkCycles(parents: Map<number, number>): void {
  const checked = new Set<number>();
  for (const start of parents.keys()) {
    const path = new Set<number>();
    let id = start;
    while (id && !checked.has(id)) {
      if (path.has(id)) throw new Error(`Menu hierarchy cycle at item ${id}.`);
      path.add(id);
      id = parents.get(id) ?? 0;
    }
    for (const visited of path) checked.add(visited);
  }
}

/** 只在变更父级或所属菜单时读取相关树，按整批最终状态检查循环、跨菜单父级和遗留子项。 */
export async function validateMenuHierarchy(client: WordPressClient, changes: Change[]): Promise<void> {
  const affected = changes.filter(({ id, data }) =>
    id === undefined ? !!data.parent : data.menuId !== undefined || data.parent !== undefined,
  );
  if (!affected.length) return;
  const parents = new Map<number, number>();
  const menus = new Set<number>();
  const ids: number[] = [];
  for (const { id, data } of affected) {
    if (id !== undefined) {
      ids.push(id);
      if (data.parent !== undefined) parents.set(id, data.parent);
    }
    if (data.menuId !== undefined) menus.add(data.menuId);
  }
  checkCycles(parents);
  // 按编号批量定位来源菜单，避免为每个待移动项分别请求详情。
  for (let offset = 0; offset < ids.length; offset += 100) {
    const include = ids.slice(offset, offset + 100);
    const data = await menuItems(client).list<{
      /** 被移动的菜单项编号。 */ id: number;
      /** 当前所属菜单。 */ menus: number;
    }>({
      /** 读取未发布菜单项。 */ context: "edit",
      include,
      /** 一次最多定位一百条。 */ perPage: 100,
      /** 包括已发布和草稿。 */ status: ["publish", "draft"],
      /** 仅查询编号与归属。 */ fields: "id,menus",
    });
    const missing = new Set(include);
    for (const row of data) {
      if (!missing.delete(row.id)) throw new Error("Unexpected menu item in hierarchy lookup.");
      assertPositiveId(row.menus, "Source menu");
      menus.add(row.menus);
    }
    if (missing.size) throw new Error("Cannot locate all menu items before moving them.");
  }
  const positions = new Map<number, Position>();
  for (const menu of menus) {
    const stack = (await readMenuTree(client, menu)).map((node) => ({ node, parent: 0 }));
    while (stack.length) {
      const { node, parent } = stack.pop()!;
      if (positions.has(node.id)) throw new Error("Menu membership changed during validation.");
      positions.set(node.id, { menu, parent });
      for (const child of node.children) stack.push({ node: child, parent: node.id });
    }
  }
  for (const { id, data } of affected) {
    if (id === undefined) {
      if (positions.get(data.parent!)?.menu !== data.menuId)
        throw new Error("Parent must belong to the destination menu.");
      continue;
    }
    const position = positions.get(id);
    if (!position) throw new Error(`Menu item ${id} disappeared during validation.`);
    position.menu = data.menuId ?? position.menu;
    position.parent = data.parent ?? position.parent;
  }
  for (const [id, { menu, parent }] of positions) {
    if (parent && positions.get(parent)?.menu !== menu)
      throw new Error(
        `Item ${id} and its parent must belong to the same menu. Move children together or reset parent to 0.`,
      );
    parents.set(id, parent);
  }
  checkCycles(parents);
}
