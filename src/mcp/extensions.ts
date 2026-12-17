import { tools } from "./registry/index.js";
import { EXTENSION_NAMES } from "./edition.js";
export { EXTENSION_NAMES };

/** 启动时校验拓展，空数组表示仅基础工具，不存在的拓展立即报错。 */
export function validateExtensions(groups: readonly string[] | undefined): void {
  if (
    groups !== undefined &&
    (!Array.isArray(groups) || groups.some((group) => !(EXTENSION_NAMES as readonly string[]).includes(group)))
  ) {
    if (!EXTENSION_NAMES.length) throw new TypeError("This build does not support extensions.");
    throw new TypeError(`extensions must contain only: ${EXTENSION_NAMES.join(", ")}.`);
  }
}

/** 使用定义中明确声明的工具归属，基础工具始终启用。 */
export function isToolEnabled(name: string, groups: readonly string[] | undefined): boolean {
  const tool = tools.get(name);
  if (!tool) return false;
  const owner = tool.extension;
  return owner === undefined || groups === undefined || groups.includes(owner);
}
