import { MAX_INLINE_ITEMS } from "../../features/support/batch-input.js";
import { z } from "zod";
import { normalizeRestApiDomain } from "../../features/base/router/service.js";

/** 判断站点地址是否是适合作为 WordPress 根地址的 HTTP(S) URL。 */
export function isSafeSiteUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

/** WordPress 站点根地址的 MCP 校验 schema。 */
export const siteUrlSchema = z
  .string()
  .url()
  .refine(
    isSafeSiteUrl,
    "WordPress site URL must use HTTP or HTTPS and cannot contain credentials, a query, or a fragment.",
  );

/** `wp_route_query` 使用的裸域名 schema，固定由服务端拼接 HTTPS 和 REST 路径。 */
export const restApiDomainSchema = z.string().refine((value) => {
  try {
    normalizeRestApiDomain(value);
    return true;
  } catch {
    return false;
  }
}, "Domain must be a bare hostname such as example.com, without https://, a port, credentials, path, query, or fragment.");

/** 不执行 trim 转换、但拒绝空字符串和纯空白字符串的 MCP schema。 */
export const nonBlankStringSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0, "Value must contain at least one non-whitespace character.");

/** 所有需要连接 WordPress 站点的工具都支持的通用输入字段。 */
export const globalInputShape = {
  /** 已保存的客户名称，禁止传入账号凭据。 */
  client: nonBlankStringSchema.describe("Saved client name."),
  /** 可选的同源站点地址。 */
  siteUrl: siteUrlSchema.optional(),
};

/** 原生插件与主题查询支持的包类型。 */
export const packageTypeSchema = z.enum(["plugin", "theme"]);

/** 删除和统一更新使用的目标编号集合，由领域层校验唯一性。 */
const batchIds = z.array(z.number().int().positive()).min(1).max(MAX_INLINE_ITEMS);

/** 删除只能指定单条编号或一组唯一编号。 */
export const deleteInputShape = {
  /** 删除单条记录时指定的目标编号。 */
  id: z.number().int().positive().optional(),
  /** 批量删除目标，不允许和单条编号同时出现。 */
  ids: batchIds.optional().describe("Unique IDs instead of id."),
};

/** 内联条目和顶层数据共享同一校验对象，使协议可以引用已声明的数据结构。 */
export function upsertInputShape(data: z.ZodTypeAny) {
  return {
    /** 整批使用同一种操作，创建时条目编号仅用于关联来源。 */
    operation: z.enum(["create", "update"]),
    /** 单条更新的目标编号。 */
    id: z.number().int().positive().optional().describe("Single update only."),
    /** 单条写入或统一更新的数据。 */
    data: data.optional(),
    /** 将同一份数据应用到多个目标。 */
    ids: batchIds.optional().describe("Update only. Apply data to unique IDs."),
    /** 逐项写入的数据，批量模式禁止本地内容和元数据文件。 */
    items: z
      .array(
        z
          .object({
            /** 更新时必须提供目标编号，创建时可保留来源编号。 */
            id: z.number().int().positive().optional(),
            /** 当前条目的业务字段。 */
            data,
          })
          .strict(),
      )
      .min(1)
      .max(MAX_INLINE_ITEMS)
      .optional()
      .describe("Replace top-level id/ids/data. Source id on create, required target id on update."),
    /** 文件条目与内联条目格式一致。 */
    jsonFile: nonBlankStringSchema.optional().describe("JSON file instead of items."),
  };
}
