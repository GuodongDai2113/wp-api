import { createWordPressRegistry } from "../../../includes/registry.js";
import { createResourceResolver, getRestResources, type ResourceType } from "../../../includes/rest/definitions.js";
import { registrationOwner, isDefinitionEnabled } from "../extension-scope.js";
export * from "../../../includes/rest/definitions.js";

/** 捕获注册时的扩展归属，在每次访问时检查调用方可见范围。 */
export function createBusinessRegistry() {
  return createWordPressRegistry(() => {
    const owner = registrationOwner();
    return () => isDefinitionEnabled(owner);
  });
}

/** 业务层共用的注册表与原生默认注册表相互隔离。 */
export const businessRegistry = createBusinessRegistry();
/** 按本次调用可见的定义解析业务目标。 */
export const resolveResourceTarget = createResourceResolver(businessRegistry);
/** 为工具枚举当前可见的原生标识。 */
export function getResourceNames(type?: ResourceType) {
  return getRestResources(businessRegistry)
    .filter((config) => !type || config.type === type)
    .map((config) => config.wpName);
}
