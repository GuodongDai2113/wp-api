import { AsyncLocalStorage } from "node:async_hooks";

/** 一次服务装配或工具调用所使用的拓展可见性。 */
interface ExtensionScope {
  /** 启用的拓展名称；省略表示全部启用。 */
  enabled?: ReadonlySet<string>;
  /** 判断工具是否属于当前启用能力的函数。 */
  toolEnabled: (name: string) => boolean;
}

/** 隔离并发服务调用的启用状态，不修改全局注册定义。 */
const scopes = new AsyncLocalStorage<ExtensionScope>();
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
  const enabled = scopes.getStore()?.enabled;
  return owner === undefined || enabled === undefined || enabled.has(owner);
}

/** 判断模式关联工具在当前调用中是否可用。 */
export function isScopedToolEnabled(name: string): boolean {
  return scopes.getStore()?.toolEnabled(name) ?? true;
}

/** 在隔离的拓展状态下装配服务或执行异步业务，状态随 Promise 链传递。 */
export function withExtensionScope<T>(
  enabled: readonly string[] | undefined,
  toolEnabled: (name: string) => boolean,
  action: () => T,
): T {
  return scopes.run({ enabled: enabled === undefined ? undefined : new Set(enabled), toolEnabled }, action);
}
