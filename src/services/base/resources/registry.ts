import { nativeFields } from "../../support/objects.js";
import { createWordPress, type RemoteType } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";

/** 将 SDK 的两个路由属性恢复为工具承诺的 REST 原始字段名。 */
function nativeType(row: RemoteType) {
  return nativeFields(row, ["restBase", "restNamespace"]);
}

/** 远程注册目录查询参数。 */
export interface RegistryInput {
  /** 要读取的目录种类。 */
  resource: "postTypes" | "taxonomies" | "statuses";
  /** 查询整个目录或按原生标识查询单项。 */
  operation: "list" | "get";
  /** 单项查询使用的原生标识。 */
  name?: string;
  /** 以查看或编辑上下文请求当前账号有权读取的字段。 */
  context?: "view" | "edit";
}

/** 从当前连接实时读取 WordPress 注册目录，保持按标识索引的原生响应。 */
export async function queryRegistry(client: WordPressClient, input: RegistryInput) {
  const { resource, operation, name, context } = input;
  if (operation !== "list" && operation !== "get") throw new TypeError("Registry operation must be list or get.");
  if (operation === "get" ? typeof name !== "string" || !/^[a-zA-Z0-9_-]+$/.test(name) : name !== undefined)
    throw new TypeError("Provide a valid name only for registry get.");
  if (context !== undefined && context !== "view" && context !== "edit")
    throw new TypeError("Invalid registry context.");
  const wp = createWordPress(client);
  if (resource === "statuses") return name ? wp.getPostStatus(name, context) : wp.getPostStatuses(context);
  if (resource !== "postTypes" && resource !== "taxonomies") throw new TypeError("Unknown registry resource.");
  if (name)
    return nativeType(
      await (resource === "postTypes" ? wp.getRemotePostType(name, context) : wp.getRemoteTaxonomy(name, context)),
    );
  const entries = await (resource === "postTypes"
    ? wp.getRemotePostTypes(context)
    : wp.getRemoteTaxonomies(undefined, context));
  return Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, nativeType(value)]));
}
