import { fieldsSchema } from "./fields.js";
import { MAX_INLINE_ITEMS } from "../../services/base/batch-input.js";
import { z } from "zod";
import { normalizeRestApiDomain } from "../../services/base/router/service.js";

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
  client: nonBlankStringSchema,
  /** 可选的同源站点地址。 */
  siteUrl: siteUrlSchema.optional(),
};

/** 原生插件与主题查询支持的包类型。 */
export const packageTypeSchema = z.enum(["plugin", "theme"]);

/** 目录和媒体共用的两种读取操作。 */
export const listOrGet = z.enum(["list", "get"]);

/** 读取公开视图或需要权限的编辑视图。 */
export const readContext = z.enum(["view", "edit"]).optional();

/** 所有对象编号必须是正整数。 */
const id = z.number().int().positive();

/** 筛选条件禁止空数组，写入时清空关联另行处理。 */
export const filterIds = z.array(id).min(1);

/** 文章、分类项和媒体共用的单条查询及返回控制。 */
export const entityReadShape = {
  /** 详情操作使用顶层编号。 */
  id: id.optional(),
  /** 编辑视图可以读取原文。 */
  context: readContext,
  /** 在当前实体上按点分路径选择字段。 */
  fields: fieldsSchema,
};

/** 文章、分类项和附件的集合均可按编号筛选。 */
export const entityFilters = {
  /** 仅保留指定编号。 */
  include: filterIds.optional(),
  /** 排除指定编号。 */
  exclude: filterIds.optional(),
};

/** 统一限制内联批量条目数量，文件批量操作另有字节限制。 */
export function inlineItems<T extends z.ZodTypeAny>(item: T) {
  return z.array(item).min(1).max(MAX_INLINE_ITEMS).optional();
}

/** 单条数据与批量条目共用一份严格的写入结构，创建可携带来源编号。 */
export function writeInputShape(data: z.ZodTypeAny, allowCreate = false) {
  return {
    /** 单条更新目标。 */
    id: id.optional(),
    /** 单条写入或同值批量更新的数据。 */
    data: data.optional(),
    /** 更新条目要求目标编号，创建条目允许来源编号。 */
    items: inlineItems(
      z
        .object({
          /** 更新目标或创建来源。 */
          id: allowCreate ? id.optional() : id,
          /** 仅允许当前工具声明的业务字段。 */
          data,
        })
        .strict(),
    ),
  };
}

/** 删除和同值批量更新共用编号范围及条目上限。 */
const batchIds = inlineItems(id);

/** 删除时必须在单条和批量目标中二选一。 */
export const deleteInputShape = {
  /** 单个删除目标。 */
  id: id.optional(),
  /** 批量删除的唯一编号。 */
  ids: batchIds,
};

/** 创建和更新支持同值更新、逐项写入或文件导入。 */
export function upsertInputShape(data: z.ZodTypeAny) {
  return {
    /** 显式区分创建与更新。 */
    operation: z.enum(["create", "update"]),
    ...writeInputShape(data, true),
    /** 仅批量同值更新使用。 */
    ids: batchIds,
    /** 文件内容格式与内联条目一致。 */
    jsonFile: nonBlankStringSchema.optional(),
  };
}

/** 所有分页集合支持搜索；工具可补充自己的筛选字段或限定搜索范围。 */
export function collectionQuery(filters: z.ZodRawShape = {}) {
  return z
    .object({
      /** 列表页码从一开始。 */
      page: z.number().int().positive().optional(),
      /** WordPress 每页数量上限为一百。 */
      per_page: z.number().int().min(1).max(100).optional(),
      /** 在站点查询集合时搜索文本。 */
      search: z.string().optional(),
      ...filters,
    })
    .strict()
    .optional();
}
