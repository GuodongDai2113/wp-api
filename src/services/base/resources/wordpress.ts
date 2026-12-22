import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { type ResourceType } from "./definitions.js";
import {
  queryResource,
  createResources,
  updateResources,
  deleteResources,
  type ResourceCreateToolInput,
  type ResourceUpdateToolInput,
  type ResourceDeleteToolInput,
} from "./service.js";
import { isBatchWrite } from "../batch-input.js";
import {
  createWordPress as createSdkWordPress,
  type WordPress,
  type WordPressRegistry,
} from "@jellydai/wp-ts-sdk/includes";
import { businessRegistry, createResourceResolver } from "./definitions.js";
import { normalizeWordPressQuery, type WordPressQueryInput } from "./options.js";
/** 分别保留单条、同值批量和逐项写入的参数组合，资源目标由当前作用域解析。 */
type WithoutTarget<T> = T extends unknown ? Omit<T, "target"> : never;

/** 调用方明确指定创建或更新，禁止根据编号存在与否猜测意图。 */
export type WordPressWriteInput =
  | ({ /** 新建资源。 */ operation: "create" } & WithoutTarget<ResourceCreateToolInput>)
  | ({ /** 更新已有资源。 */ operation: "update" } & WithoutTarget<ResourceUpdateToolInput>);

/** 删除参数沿用单条和批量互斥约定。 */
export type WordPressDeleteInput = Omit<ResourceDeleteToolInput, "target">;

/** 仅允许当前操作的顶层字段，避免写入时静默忽略误传的筛选条件。 */
function checkOperationKeys(input: object, allowed: readonly string[]) {
  for (const key of Object.keys(input))
    if (!allowed.includes(key)) throw new TypeError("Unexpected operation field: " + key);
}

/** 通过 SDK 的公共类型保留完整站点接口，避免声明文件引用其内部模块。 */
interface WordPressService extends WordPress<WordPressClient> {
  query(type: ResourceType, name: string, input: WordPressQueryInput): ReturnType<typeof queryResource>;
  write(
    type: ResourceType,
    name: string,
    input: WordPressWriteInput,
  ): ReturnType<typeof createResources | typeof updateResources>;
  delete(type: ResourceType, name: string, input: WordPressDeleteInput): ReturnType<typeof deleteResources>;
}

/** 为 SDK 站点实例增加批量文件、导出和工具参数支持。 */
export function createWordPress(client: WordPressClient, registry?: WordPressRegistry): WordPressService {
  const wp = createSdkWordPress(client, registry ?? businessRegistry);
  const resolveTarget = createResourceResolver(wp.registry);
  return {
    ...wp,
    /** 按工具约定执行列表、详情或计数，完整结果保留插件字段。 */
    async query(type, name, input) {
      const target = resolveTarget(type, name);
      return queryResource(client, normalizeWordPressQuery(target, input));
    },
    /** 使用同一入口执行单条、内联批量或文件写入，保留逐项执行结果。 */
    async write(type, name, input) {
      const target = resolveTarget(type, name);
      checkOperationKeys(input, ["operation", "id", "ids", "items", "data", "jsonFile"]);
      if (input.operation === "create") {
        if ("id" in input || "ids" in input) throw new TypeError("create does not accept id or ids.");
        // 动态解析的目标与数据在资源服务中按实际类型联合校验。
        return createResources(client, { ...input, target } as ResourceCreateToolInput);
      }
      if (input.operation !== "update") throw new TypeError("Expected create or update.");
      if (!isBatchWrite(input) && !("id" in input)) throw new TypeError("Single update requires id.");
      return updateResources(client, { ...input, target } as ResourceUpdateToolInput);
    },
    /** 分类项固定永久删除，文章沿用资源策略，失败不会自动切换删除模式。 */
    async delete(type, name, input) {
      const target = resolveTarget(type, name);
      checkOperationKeys(input, ["id", "ids", "force"]);
      if (input.force !== undefined && (type === "taxonomy" || typeof input.force !== "boolean"))
        throw new TypeError("Only posts accept a boolean force.");
      return deleteResources(client, { ...input, target });
    },
  };
}
