import { createWordPress } from "@jellydai/wp-ts-sdk/includes";
import type { RestRequester } from "@jellydai/wp-ts-sdk/client";
import { registryFor, sdkTarget, type ResourceTarget } from "./definitions.js";

/** 写入中显式指定的父级关系，创建条目的来源编号不参与目标校验。 */
interface ParentChange {
  /** 更新目标的资源编号。 */
  id?: number;
  /** 目标父级，零表示解除关联。 */
  parent?: number;
}

/** 先检查批次内部的父链，再通过同类型单条路由读取缺失祖先，避免跨类型父级和循环。 */
export async function validateHierarchy(
  client: RestRequester,
  target: ResourceTarget,
  changes: ParentChange[],
): Promise<void> {
  const parents = new Map<number, number>();
  const roots = new Set<number>();
  for (const { id, parent } of changes) {
    if (parent === undefined) continue;
    if (id !== undefined) parents.set(id, parent);
    if (parent) roots.add(parent);
  }
  if (!roots.size) return;
  // 先检查已知关系，批内自指和循环不需要发起任何请求。
  const local = new Set<number>();
  for (const start of roots) {
    let id = start;
    const path = new Set<number>();
    while (id && parents.has(id) && !local.has(id)) {
      if (path.has(id)) throw new TypeError("Resource parent cycle at " + id);
      path.add(id);
      id = parents.get(id)!;
    }
    for (const visited of path) local.add(visited);
  }
  const { rest } = createWordPress(client, registryFor(target));
  const checked = new Set<number>();
  for (const start of roots) {
    let id = start;
    const seen = new Set<number>();
    while (id && !checked.has(id)) {
      if (seen.has(id)) throw new TypeError("Resource parent cycle at " + id);
      seen.add(id);
      // 即使父级本身也在更新批次内，仍须确认该编号属于当前资源。
      const data = await rest.get({
        /** 根据原始目标保留站点注册表对应的控制器。 */ target: sdkTarget(target),
        id,
        /** 只获取校验祖先所需的字段。 */ fields: "id,parent",
        /** 以编辑权限读取未公开的父级。 */ context: "edit",
      });
      if (data.id !== id || typeof data.parent !== "number" || !Number.isSafeInteger(data.parent) || data.parent < 0)
        throw new Error("Cannot verify parent " + id);
      id = parents.get(id) ?? data.parent;
    }
    for (const visited of seen) checked.add(visited);
  }
}
