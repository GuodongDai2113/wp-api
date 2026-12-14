import { registrationOwner, isDefinitionEnabled } from "../../support/extension-scope.js";

/** 资源注册所属拓展，用于隔离不同实例的启用状态。 */
const resourceOwners = new Map<string, string | undefined>();

/** WordPress post 类型资源名称。 */
export type PostResourceName = string;

/** WordPress taxonomy 类型资源名称。 */
export type TaxonomyResourceName = string;

/** 纯 MCP 资源工具支持的全部资源名称。 */
export type ResourceName = PostResourceName | TaxonomyResourceName;

/** 资源请求体的业务类型。 */
export type ResourceType = "post" | "taxonomy";

/** 删除资源时的默认删除模式。 */
export type DeleteMode = "trash" | "force";

/** Post 类型资源目标。 */
export interface PostResourceTarget {
  /** 固定为 post，用于判别 post 类型资源。 */
  type: "post";
  /** 要操作的具体 post 类型资源。 */
  resource: PostResourceName;
}

/** Taxonomy 类型资源目标。 */
export interface TaxonomyResourceTarget {
  /** 固定为 taxonomy，用于判别 taxonomy 类型资源。 */
  type: "taxonomy";
  /** 要操作的具体 taxonomy 类型资源。 */
  resource: TaxonomyResourceName;
}

/** 资源工具使用的判别目标。 */
export type ResourceTarget = PostResourceTarget | TaxonomyResourceTarget;

/** 某类 MCP 资源对应的 WordPress REST 路由和行为配置。 */
export interface ResourceConfig {
  /** 资源所属的业务类型。 */
  type: ResourceType;
  /** WordPress REST route 中 `wp/v2/` 之后的路径。 */
  route: string;
  /** 删除时应进入回收站还是永久删除。 */
  deleteMode: DeleteMode;
  /** 可通过 categories 参数赋值的分类字段；未配置表示不支持。 */
  categoryField?: string;
  /** 写入前同步验证元数据；抛出异常时终止单条或批量请求。 */
  validateMeta?: (meta: Readonly<Record<string, unknown>>) => void;
  /** 导出时转换元数据；接收副本，不改变远端响应对象。 */
  exportMeta?: (meta: Record<string, unknown>) => Record<string, unknown>;
}

/** 全部资源的声明式路由、类型和删除策略注册表。 */
export const RESOURCE_DEFINITIONS: Partial<Record<ResourceName, ResourceConfig>> = {
  posts: { type: "post", route: "posts", deleteMode: "trash", categoryField: "categories" },
  pages: { type: "post", route: "pages", deleteMode: "trash" },
  categories: { type: "taxonomy", route: "categories", deleteMode: "force" },
};

/** 判断字符串是否为当前支持的资源名称。 */
export function isResourceName(resourceName: string): resourceName is ResourceName {
  return (
    Object.prototype.hasOwnProperty.call(RESOURCE_DEFINITIONS, resourceName) &&
    isDefinitionEnabled(resourceOwners.get(resourceName))
  );
}

/** 根据资源名称返回声明式配置，并拒绝未知名称。 */
export function getResourceConfig(resourceName: string): ResourceConfig {
  if (!isResourceName(resourceName)) {
    throw new Error(`Unknown resource: ${resourceName}`);
  }
  return RESOURCE_DEFINITIONS[resourceName]!;
}

/** 校验资源目标中的 type 与具体资源注册类型一致。 */
export function getResourceTargetConfig(target: ResourceTarget): ResourceConfig {
  if (typeof target !== "object" || target === null) {
    throw new Error("Resource target must be an object.");
  }
  const config = getResourceConfig(target.resource);
  if (target.type !== config.type) {
    throw new Error(
      `Resource ${target.resource} requires target type ${config.type}, received ${String(target.type)}.`,
    );
  }
  return config;
}
/** 定义 MCP 支持的 WordPress 资源及其 REST 映射。 */

/** 将拓展声明的资源路由和字段规则注入通用 CRUD。 */
export function registerResources(definitions: Partial<Record<ResourceName, ResourceConfig>>): void {
  for (const [name, config] of Object.entries(definitions)) {
    if (
      !config ||
      !/^[A-Za-z0-9_-]+$/.test(name) ||
      !/^[A-Za-z0-9_-]+$/.test(config.route) ||
      !["post", "taxonomy"].includes(config.type) ||
      !["trash", "force"].includes(config.deleteMode)
    ) {
      throw new TypeError(`Invalid resource registration: ${name}`);
    }
    if (Object.hasOwn(RESOURCE_DEFINITIONS, name)) throw new Error(`Resource already registered: ${name}`);
  }
  for (const [name, config] of Object.entries(definitions)) {
    Object.defineProperty(RESOURCE_DEFINITIONS, name, { value: Object.freeze({ ...config }), enumerable: true });
    resourceOwners.set(name, registrationOwner());
  }
}

/** 返回已注册的资源名称，供协议层动态生成参数定义。 */
export function getResourceNames(type?: ResourceType): string[] {
  return Object.keys(RESOURCE_DEFINITIONS).filter(
    (name) => isResourceName(name) && (!type || RESOURCE_DEFINITIONS[name]?.type === type),
  );
}
