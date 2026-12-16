import type { RestRequester } from "../../core/index.js";
import type { WordPressRegistry } from "../registry.js";
import {
  createResourceResolver,
  getResourceTargetConfig,
  getRestResources,
  type ResourceTarget,
} from "./definitions.js";
import { getResource, readResourcePage } from "./query.js";
import { createResource, updateResource, deleteResource } from "./mutation.js";
import type {
  ResourceGetInput,
  ResourceListInput,
  ResourceCreateInput,
  ResourceUpdateInput,
  ResourceDeleteInput,
} from "./types.js";

export type {
  ResourceType,
  ResourceTarget,
  PostResourceTarget,
  TaxonomyResourceTarget,
  ResourceConfig,
} from "./definitions.js";
export type * from "./types.js";
export type { ListResult, Pagination } from "./response.js";
export * from "./batch.js";

/** 将原始 REST 资源操作绑定到指定站点，每次按当前注册表解析目标，保留响应中的扩展字段。 */
export function createWordPressRest(client: RestRequester, registry: WordPressRegistry) {
  return {
    /** 根据文章类型或分类法生成资源标识。 */
    resolve: createResourceResolver(registry),
    /** 枚举当前注册表可访问的资源配置。 */
    resources: () => getRestResources(registry),
    /** 重新解析资源标识，支持传入复制或反序列化后的对象。 */
    getConfig: (target: ResourceTarget) => getResourceTargetConfig(target, registry),
    /** 按编号读取资源。 */
    get: (input: ResourceGetInput) => getResource(client, input, registry),
    /** 按筛选条件读取一页资源与分页信息。 */
    list: (input: ResourceListInput) => readResourcePage(client, input, registry),
    /** 校验原生写入字段后创建资源。 */
    create: (input: ResourceCreateInput) => createResource(client, input, registry),
    /** 按编号更新资源并检查父级关系。 */
    update: (input: ResourceUpdateInput) => updateResource(client, input, registry),
    /** 按资源类型执行回收或永久删除。 */
    delete: (input: ResourceDeleteInput) => deleteResource(client, input, registry),
  };
}

/** 已绑定站点的 REST 资源操作集合。 */
export type WordPressRest = ReturnType<typeof createWordPressRest>;
