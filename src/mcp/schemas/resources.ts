import { z } from "zod";
import { getResourceNames, resourceIdentifiers } from "../../features/base/resources/definitions.js";

/** 在当前服务的拓展作用域内生成资源枚举，避免缓存其他实例的资源。 */
export function resourceSchemas() {
  /** WordPress 原生 REST 资源名称的 MCP 校验 schema。 */
  const resourceSchema = z.enum(getResourceNames() as [string, ...string[]]);

  /** 文章类型枚举包含当前实例可见的自定义文章类型。 */
  const postTypeSchema = z.enum([...resourceIdentifiers("post").keys()] as [string, ...string[]]);
  /** 分类法枚举使用原生标识，独立于 REST 路由。 */
  const taxonomySchema = z.enum([...resourceIdentifiers("taxonomy").keys()] as [string, ...string[]]);
  return { resourceSchema, postTypeSchema, taxonomySchema };
}
