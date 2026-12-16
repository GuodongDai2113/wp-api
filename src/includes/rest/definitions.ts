import { defaultRegistry, type WordPressRegistry } from "../registry.js";
import { deriveRoutes } from "./routes.js";
import { validateResourceFields } from "./taxonomy.js";

/** 可通过通用 REST 路由操作的对象类型。 */
export type ResourceType = "post" | "taxonomy";
/** 文章目标由注册的文章类型标识。 */
export interface PostResourceTarget {
  /** 标识文章控制器。 */
  type: "post";
  /** 原生文章类型名称。 */
  post_type: string;
}
/** 分类项目标由注册的分类法标识。 */
export interface TaxonomyResourceTarget {
  /** 标识分类项控制器。 */
  type: "taxonomy";
  /** 原生分类法名称。 */
  taxonomy: string;
}
/** 按控制器区分同名文章类型与分类法。 */
export type ResourceTarget = PostResourceTarget | TaxonomyResourceTarget;

/** 读取目标对应的原生标识。 */
export function resourceName(target: ResourceTarget) {
  return target.type === "post" ? target.post_type : target.taxonomy;
}

/** 指定资源的 WordPress REST 路由和行为配置。 */
export interface ResourceConfig {
  /** 资源对应的 REST 控制器类型。 */
  type: ResourceType;
  /** 对外使用的文章类型或分类法标识。 */
  wpName: string;
  /** WordPress REST route 中 `wp/v2/` 之后的路径。 */
  route: string;
  /** 可通过 categories 参数赋值的分类字段；未配置表示不支持。 */
  categoryField?: string;
  /** 标签关联的 REST 字段，未配置时禁止按标签筛选和赋值。 */
  tagField?: string;
  /** 原生分类法标识到 REST 字段的映射，仅开放已明确注册的关联。 */
  taxonomies?: Readonly<Record<string, string>>;
  /** 是否支持父级。 */
  hierarchical: boolean;
  /** 是否允许写入页面或自定义文章的菜单顺序。 */
  supportsMenuOrder?: boolean;
}

/** 拒绝非法路径、重复路由与分类字段冲突。 */
function checkedRoutes(registry: WordPressRegistry, selection?: Parameters<typeof deriveRoutes>[1]) {
  const configs = deriveRoutes(registry, selection);
  const routes = new Set<string>();
  for (const config of configs) {
    if (!/^[A-Za-z0-9_-]+$/.test(config.route)) throw new TypeError("Invalid REST route: " + config.route);
    const route = config.route.toLowerCase();
    if (routes.has(route)) throw new Error("Duplicate REST route: " + config.route);
    routes.add(route);
    validateResourceFields(config);
  }
  return configs;
}

/** 实例目标只关联所属注册表，读取时重新检查当前可见性和路由。 */
const sources = new WeakMap<ResourceTarget, WordPressRegistry>();

/** 按类型和原生标识定位唯一的公开路由。 */
function lookup(registry: WordPressRegistry, type: ResourceType, identifier: unknown) {
  if (typeof identifier === "string") {
    const match = checkedRoutes(registry, { type, name: identifier }).find(
      (config) => config.type === type && config.wpName === identifier,
    );
    if (match) return match;
  }
  throw new TypeError("Unknown " + (type === "post" ? "postType" : "taxonomy") + ": " + String(identifier));
}

/** 为站点注册表创建目标解析函数。 */
export function createResourceResolver(registry: WordPressRegistry) {
  /** 校验端点后构造不可修改的原生目标。 */
  return function resolve(type: ResourceType, identifier: unknown): ResourceTarget {
    const { wpName } = lookup(registry, type, identifier);
    const target: ResourceTarget = type === "post" ? { type, post_type: wpName } : { type, taxonomy: wpName };
    sources.set(target, registry);
    return Object.freeze(target);
  };
}

/** 通过默认注册表解析原生目标。 */
export const resolveResourceTarget = createResourceResolver(defaultRegistry);

/** 读取目标所属站点的当前 REST 配置。 */
export function getResourceTargetConfig(target: ResourceTarget): ResourceConfig {
  if (typeof target !== "object" || target === null) throw new Error("Resource target must be an object.");
  return lookup(sources.get(target) ?? defaultRegistry, target.type, resourceName(target));
}

/** 枚举站点公开的文章类型与分类法。 */
export function getRestResources(registry: WordPressRegistry) {
  return checkedRoutes(registry);
}
