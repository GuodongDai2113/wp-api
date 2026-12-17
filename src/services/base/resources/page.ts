import { createWordPress, type WordPressRest, type ResourceListInput as SdkList } from "@jellydai/wp-ts-sdk/includes";
import type { RestRequester } from "@jellydai/wp-ts-sdk/client";
import { getResourceTargetConfig, registryFor, sdkTarget, type ResourceTarget } from "./definitions.js";
import type { ResourceListInput } from "./contracts.js";

/** 绑定当前站点的 SDK 资源接口，保留工具对 REST 命名空间的限制。 */
export function resourceApi(client: RestRequester, target: ResourceTarget) {
  getResourceTargetConfig(target);
  return createWordPress(client, registryFor(target)).rest;
}

/** 仅透传工具公开的集合字段，右侧名称由 SDK 查询类型约束。 */
export const collectionFields: ReadonlyMap<string, keyof SdkList> = new Map([
  ["page", "page"],
  ["per_page", "perPage"],
  ["search", "search"],
  ["slug", "slug"],
  ["include", "include"],
  ["exclude", "exclude"],
  ["order", "order"],
  ["orderby", "orderBy"],
  ["parent", "parent"],
  ["post", "post"],
  ["hide_empty", "hideEmpty"],
  ["author", "author"],
  ["author_exclude", "authorExclude"],
  ["parent_exclude", "parentExclude"],
  ["status", "status"],
  ["modified_after", "modifiedAfter"],
  ["modified_before", "modifiedBefore"],
  ["after", "after"],
  ["before", "before"],
  ["categories", "categories"],
  ["tags", "tags"],
  ["taxonomies", "taxonomies"],
] satisfies [keyof ResourceListInput, keyof SdkList][]);

/** 将工具公开的原生排序值转换为 SDK 枚举，拒绝绕过工具约定的驼峰值。 */
function sdkOrder(value: unknown) {
  switch (value) {
    case "menu_order":
      return "menuOrder";
    case "include_slugs":
      return "includeSlugs";
    case "term_group":
      return "termGroup";
    case "menuOrder":
    case "includeSlugs":
    case "termGroup":
      throw new TypeError("Invalid query.orderby.");
    default:
      return value;
  }
}

/** 仅透传明确提供的集合字段，目标能力、筛选组合和编码交给 SDK 校验。 */
export async function readResourcePage(rest: WordPressRest, input: ResourceListInput, context?: "edit") {
  const args: Record<string, unknown> = {};
  const paths: string[] = [];
  for (const [key, name] of collectionFields) {
    const value = input[key as keyof ResourceListInput];
    if (value === undefined || !Object.hasOwn(input, key)) continue;
    args[name] = key === "orderby" ? sdkOrder(value) : value;
    paths.push("query." + key);
  }
  try {
    return await rest.list({ target: sdkTarget(input.target), fields: input._fields, context, ...args } as SdkList);
  } catch (error) {
    // 只给 SDK 的普通参数错误补充工具字段路径，保留 HTTP 异常和站点错误的原始类型。
    if (
      !paths.length ||
      !(error instanceof Error) ||
      (error.constructor !== Error && error.constructor !== TypeError) ||
      "code" in error
    )
      throw error;
    throw new TypeError(paths.join(", ") + ": " + error.message, { cause: error });
  }
}
