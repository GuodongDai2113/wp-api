import { z } from "zod";
import { getResourceNames } from "../../features/base/resources/definitions.js";

/** 在当前服务的拓展作用域内生成资源枚举，避免缓存其他实例的资源。 */
export function resourceSchemas() {
  /** WordPress 原生 REST 资源名称的 MCP 校验 schema。 */
  const resourceSchema = z.enum(getResourceNames() as [string, ...string[]]);

  /** WordPress post 类型资源名称 schema。 */
  const postResourceSchema = z.enum(getResourceNames("post") as [string, ...string[]]);

  /** WordPress taxonomy 类型资源名称 schema。 */
  const taxonomyResourceSchema = z.enum(getResourceNames("taxonomy") as [string, ...string[]]);

  /** 使用 type 判别 post 与 taxonomy 的资源目标 schema。 */
  const resourceTargetSchema = z.discriminatedUnion("type", [
    z
      .object({
        /** 资源类别判别字段。 */
        type: z.literal("post"),
        /** 当前实例允许的资源名称。 */
        resource: postResourceSchema,
      })
      .strict(),
    z
      .object({
        /** 资源类别判别字段。 */
        type: z.literal("taxonomy"),
        /** 当前实例允许的资源名称。 */
        resource: taxonomyResourceSchema,
      })
      .strict(),
  ]);

  return { resourceSchema, postResourceSchema, resourceTargetSchema };
}
