import { z } from "zod";
import { getResourceNames } from "../../services/base/resources/definitions.js";

/** 在当前服务的拓展作用域内生成资源枚举，避免缓存其他实例的资源。 */
export function resourceSchemas() {
  /** 文章类型枚举包含当前实例可见的自定义文章类型。 */
  const postTypeSchema = z.enum(getResourceNames("post") as [string, ...string[]]);
  /** 分类法枚举使用原生标识，独立于 REST 路由。 */
  const taxonomySchema = z.enum(getResourceNames("taxonomy") as [string, ...string[]]);
  /** 不区分资源种类的工具只允许唯一标识，避免同名时误选。 */
  const names = [...postTypeSchema.options, ...taxonomySchema.options].filter(
    (name) => !postTypeSchema.options.includes(name) || !taxonomySchema.options.includes(name),
  );
  const resourceSchema = z.enum(names);
  return { postTypeSchema, taxonomySchema, resourceSchema };
}
