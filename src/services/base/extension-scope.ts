import { AsyncLocalStorage } from "node:async_hooks";

/** 使用独立异步上下文限定扩展定义的可见范围。 */
const scopes = new AsyncLocalStorage<ReadonlySet<string> | undefined>();
/** 记录注册过程中定义所属的拓展。 */
const owners = new AsyncLocalStorage<string>();

/** 在指定拓展身份下执行同步注册。 */
export function registerExtensionDefinitions<T>(name: string, register: () => T): T {
  return owners.run(name, register);
}

/** 返回当前注册定义的拓展归属，基础定义没有归属。 */
export function registrationOwner(): string | undefined {
  return owners.getStore();
}

/** 判断定义所属拓展在当前调用中是否启用。 */
export function isDefinitionEnabled(owner: string | undefined): boolean {
  const enabled = scopes.getStore();
  return owner === undefined || enabled === undefined || enabled.has(owner);
}

/** 在单次操作的异步调用链内限制可见的扩展定义。 */
export function withEnabledExtensions<T>(enabled: readonly string[] | undefined, action: () => T): T {
  return scopes.run(enabled === undefined ? undefined : new Set(enabled), action);
}
