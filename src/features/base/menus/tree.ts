import type { WordPressClient } from "../../../core/index.js";
import { toListResult } from "../../../includes/rest/response.js";

/** 菜单树节点；数组位置表示同级顺序，不重复输出父级和排序字段。 */
export interface MenuTreeNode {
  /** 菜单项 ID，可直接用于更新或删除。 */
  id: number;
  /** 菜单项标题，优先使用可编辑原文。 */
  title: string;
  /** 菜单项的目标链接。 */
  url: string;
  /** 仅非发布状态时返回，避免将草稿误认为已展示项。 */
  status?: string;
  /** 按菜单顺序排列的子节点，叶节点为空数组。 */
  children: MenuTreeNode[];
}

/** 构建有序菜单树；重复 ID、缺失父级和循环关系直接报错，避免静默丢项或伪造层级。 */
export function buildMenuTree(items: Record<string, unknown>[]): MenuTreeNode[] {
  const nodes = new Map<number, MenuTreeNode>();
  const parents = new Map<number, number>();
  const ordered = [...items].sort(
    (a, b) => Number(a.menu_order ?? 0) - Number(b.menu_order ?? 0) || Number(a.id) - Number(b.id),
  );
  for (const item of ordered) {
    const id = Number(item.id);
    const parent = Number(item.parent ?? 0);
    if (!Number.isSafeInteger(id) || id <= 0 || nodes.has(id))
      throw new Error("Invalid or duplicate menu item ID; reload the menu.");
    if (!Number.isSafeInteger(parent) || parent < 0) throw new Error(`Invalid parent for menu item ${id}.`);
    const title = typeof item.title === "object" && item.title !== null ? (item.title as Record<string, unknown>) : {};
    nodes.set(id, {
      id,
      title: String(title.raw ?? title.rendered ?? (typeof item.title === "string" ? item.title : "")),
      url: String(item.url ?? ""),
      ...(typeof item.status === "string" && item.status !== "publish" ? { status: item.status } : {}),
      children: [],
    });
    parents.set(id, parent);
  }
  const checked = new Set<number>();
  for (const id of nodes.keys()) {
    const visiting = new Set<number>();
    let current = id;
    while (current !== 0 && !checked.has(current)) {
      if (visiting.has(current)) throw new Error(`Menu hierarchy contains a cycle at item ${current}.`);
      if (!nodes.has(current))
        throw new Error(`Menu hierarchy is missing parent item ${current}; reload or repair the menu.`);
      visiting.add(current);
      current = parents.get(current)!;
    }
    for (const visited of visiting) checked.add(visited);
  }
  const roots: MenuTreeNode[] = [];
  for (const [id, node] of nodes) {
    const parent = parents.get(id)!;
    (parent === 0 ? roots : nodes.get(parent)!.children).push(node);
  }
  return roots;
}

/** 完整读取菜单项后组树，仅请求结构所需字段；分页变化或数量不一致时拒绝交付残缺树。 */
export async function readMenuTree(client: WordPressClient, menuId: number): Promise<MenuTreeNode[]> {
  const items: Record<string, unknown>[] = [];
  let expectedTotal: number | undefined;
  let expectedPages: number | undefined;
  let page = 1;
  do {
    const result = await client
      .request<Record<string, unknown>[]>({
        method: "GET",
        path: "wp/v2/menu-items",
        query: {
          menus: menuId,
          context: "edit",
          /** 显式包含草稿，避免默认仅返回已发布项造成父节点缺失。 */
          status: ["publish", "draft"],
          order: "asc",
          orderby: "menu_order",
          page,
          per_page: 100,
          _fields: "id,parent,menu_order,title,url,status",
        },
      })
      .then(toListResult);
    expectedTotal ??= result.pagination.total;
    expectedPages ??= result.pagination.totalPages;
    if (expectedTotal !== result.pagination.total || expectedPages !== result.pagination.totalPages) {
      throw new Error("Menu changed during pagination; reload the menu tree.");
    }
    items.push(...result.items);
    page++;
  } while (page <= expectedPages);
  if (items.length !== expectedTotal) throw new Error("Incomplete menu items; reload the menu tree.");
  return buildMenuTree(items);
}
