import { z } from "zod";
import { getResourceNames } from "../../services/base/resources/definitions.js";

/** 在当前服务的拓展作用域内生成资源枚举，避免缓存其他实例的资源。 */
export function resourceSchemas() {
  /** 文章类型枚举包含当前实例可见的自定义文章类型。 */
  const postTypeSchema = z.enum(getResourceNames("post") as [string, ...string[]]);
  /** 分类法枚举使用原生标识，独立于 REST 路由。 */
  const taxonomySchema = z.enum(getResourceNames("taxonomy") as [string, ...string[]]);
  return { postTypeSchema, taxonomySchema };
}
