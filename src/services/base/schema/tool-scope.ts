import { AsyncLocalStorage } from "node:async_hooks";
import { withEnabledExtensions } from "../extension-scope.js";

/** 仅业务装配和工具执行需要按名称过滤可用工具。 */
const tools = new AsyncLocalStorage<(name: string) => boolean>();

/** 判断模式关联工具在当前业务作用域中是否可用。 */
export function isScopedToolEnabled(name: string): boolean {
  return tools.getStore()?.(name) ?? true;
}

/** 将业务工具过滤器与核心扩展可见范围绑定到同一异步操作。 */
export function withExtensionScope<T>(
  enabled: readonly string[] | undefined,
  toolEnabled: (name: string) => boolean,
  action: () => T,
): T {
  return withEnabledExtensions(enabled, () => tools.run(toolEnabled, action));
}
