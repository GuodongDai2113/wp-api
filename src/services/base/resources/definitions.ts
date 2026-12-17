import {
  createWordPress,
  createWordPressRegistry,
  type PostTypeOptions,
  type TaxonomyOptions,
  type WordPressRegistry,
  type ResourceType,
  type WordPressRest,
  type ResourceTarget as SdkTarget,
} from "@jellydai/wp-ts-sdk/includes";
import { registrationOwner, isDefinitionEnabled } from "../extension-scope.js";
export type { ResourceType };

/** 保留工具回执中的原生文章类型字段。 */
export interface PostResourceTarget {
  /** 文章资源标识。 */
  type: "post";
  /** WordPress 注册的文章类型名称。 */
  post_type: string;
}
/** 分类项目标沿用 SDK 的分类法标识。 */
export type TaxonomyResourceTarget = Extract<SdkTarget, { type: "taxonomy" }>;
/** 资源服务接受的两种目标。 */
export type ResourceTarget = PostResourceTarget | TaxonomyResourceTarget;
/** 工具生成查询、批量请求和导出数据所需的端点能力。 */
export interface ResourceConfig {
  /** 当前注册对象附带的元数据处理规则。 */ metaHooks?: ResourceMetaHooks;
  /** 控制器类型。 */
  type: ResourceType;
  /** 原生注册标识。 */
  wpName: string;
  /** wp/v2 下的集合路径。 */
  route: string;
  /** 是否允许指定父级。 */
  hierarchical: boolean;
  /** 是否支持菜单排序。 */
  supportsMenuOrder: boolean;
  /** 内置分类目录字段。 */
  categoryField?: string;
  /** 内置标签字段。 */
  tagField?: string;
  /** 自定义分类法到 REST 字段的映射。 */
  taxonomies?: Readonly<Record<string, string>>;
}

/** 读取目标的注册名称。 */
export function resourceName(target: ResourceTarget) {
  return target.type === "post" ? target.post_type : target.taxonomy;
}
/** 将工具层文章标识转换为 SDK 目标。 */
export function sdkTarget(target: ResourceTarget): SdkTarget {
  return target.type === "post" ? { type: "post", postType: target.post_type } : target;
}

/** 在注册扩展时捕获所有者，并在每次解析时验证可见性。 */
export function createBusinessRegistry() {
  return createWordPressRegistry(() => {
    const owner = registrationOwner();
    return () => isDefinitionEnabled(owner);
  });
}
/** 所有工具默认使用的业务注册表。 */
export const businessRegistry = createBusinessRegistry();

/** 在工具层处理文件输入和导出，SDK 只负责原生资源。 */
export interface ResourceMetaHooks {
  /** 完成内联或文件解析后、发出写请求前执行校验。 */
  validateMeta?(meta: Readonly<Record<string, unknown>>): void;
  /** 返回允许写入导出文件的元数据。 */
  exportMeta?(meta: Readonly<Record<string, unknown>>): Record<string, unknown>;
}
/** 使用 SDK 注册对象作为键，隔离不同站点的同名资源。 */
const hooks = new WeakMap<object, ResourceMetaHooks>();
/** 向工具默认注册表添加文章类型，默认允许 REST 访问。 */
export function registerPostType(
  name: string,
  options: PostTypeOptions & { /** 文章元数据规则。 */ metaHooks?: ResourceMetaHooks } = {},
) {
  const { metaHooks, ...args } = options;
  const entry = businessRegistry.registerPostType(name, { /** 默认加入工具目录。 */ showInRest: true, ...args });
  if (metaHooks) hooks.set(entry, metaHooks);
}
/** 注册分类法并关联文章类型，继承当前扩展的可见范围。 */
export function registerTaxonomy(
  name: string,
  types: string | string[],
  options: TaxonomyOptions & { /** 分类项元数据规则。 */ metaHooks?: ResourceMetaHooks } = {},
) {
  const { metaHooks, ...args } = options;
  const entry = businessRegistry.registerTaxonomy(name, types, { /** 默认加入工具目录。 */ showInRest: true, ...args });
  if (metaHooks) hooks.set(entry, metaHooks);
}
/** 站点独立的元数据接口，不保存账号或网络客户端。 */
const catalogs = new WeakMap<WordPressRegistry, WordPressRest>();
/** 单次操作生成的目标只关联当前站点。 */
const sites = new WeakMap<ResourceTarget, WordPressRegistry>();
/** 解析本地注册信息，无需凭据，也不允许发送远程请求。 */
function catalog(registry: WordPressRegistry) {
  let rest = catalogs.get(registry);
  if (!rest) {
    rest = createWordPress(
      {
        /** 注册表查询必须在本地完成。 */
        request() {
          throw new Error("Resource discovery cannot send requests.");
        },
      },
      registry,
    ).rest;
    catalogs.set(registry, rest);
  }
  return rest;
}
/** 直接传入的普通目标使用工具默认注册表。 */
export function registryFor(target: ResourceTarget) {
  return sites.get(target) ?? businessRegistry;
}
/** 由 SDK 检查路由及扩展可见性，拆分工具保留的分类别名。 */
export function getResourceTargetConfig(target: ResourceTarget, registry = registryFor(target)): ResourceConfig {
  const config = catalog(registry).getConfig(sdkTarget(target));
  if (config.namespace && config.namespace !== "wp/v2") throw new TypeError("Unsupported REST namespace.");
  const entry = config.type === "post" ? registry.getPostType(config.slug) : registry.getTaxonomy(config.slug);
  const { category, post_tag, ...taxonomies } = config.type === "post" ? config.taxonomies : {};
  return {
    /** 当前站点和资源的私有元数据规则。 */ metaHooks: entry ? hooks.get(entry) : undefined,
    /** 原生控制器类型。 */ type: config.type,
    /** 注册名称。 */ wpName: config.slug,
    /** 经过 SDK 校验的集合路径。 */ route: config.route,
    /** 父级支持。 */ hierarchical: config.capabilities.hierarchical,
    /** 菜单排序支持。 */ supportsMenuOrder: config.capabilities.menuOrder,
    /** 内置分类目录字段。 */ categoryField: category,
    /** 内置标签字段。 */ tagField: post_tag,
    /** 自定义分类字段。 */ taxonomies: config.type === "post" ? taxonomies : undefined,
  };
}
/** 为单个站点生成工具目标并校验其路由。 */
export function createResourceResolver(registry: WordPressRegistry) {
  /** 保留文章目标类型。 */
  function resolve(type: "post", identifier: unknown): PostResourceTarget;
  /** 保留分类项目标类型。 */
  function resolve(type: "taxonomy", identifier: unknown): TaxonomyResourceTarget;
  /** 支持由工具名称确定的类型。 */
  function resolve(type: ResourceType, identifier: unknown): ResourceTarget;
  /** 仅接受 SDK 认可且工具允许操作的目标。 */
  function resolve(type: ResourceType, identifier: unknown): ResourceTarget {
    const resolved = catalog(registry).resolve(type, identifier);
    const target: ResourceTarget = resolved.type === "post" ? { type: "post", post_type: resolved.postType } : resolved;
    getResourceTargetConfig(target, registry);
    sites.set(target, registry);
    return Object.freeze(target);
  }
  return resolve;
}
/** 按当前调用的扩展权限解析目标。 */
export const resolveResourceTarget = createResourceResolver(businessRegistry);
/** 从 SDK 注册表枚举可供工具使用的标识。 */
export function getResourceNames(type?: ResourceType) {
  return catalog(businessRegistry)
    .resources()
    .filter((config) => (!type || config.type === type) && (!config.namespace || config.namespace === "wp/v2"))
    .map((config) => config.slug);
}

/** 为不区分文章与分类的扩展解析唯一目标，拒绝同名资源误写。 */
export function getResourceConfig(name: string): ResourceConfig {
  const post = getResourceNames("post").includes(name);
  const taxonomy = getResourceNames("taxonomy").includes(name);
  if (post && taxonomy) throw new TypeError("Ambiguous resource: " + name);
  if (!post && !taxonomy) throw new TypeError("Unknown resource: " + name);
  return getResourceTargetConfig(resolveResourceTarget(post ? "post" : "taxonomy", name));
}
