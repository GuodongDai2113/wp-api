import { getApiRoute } from "../../../services/base/router/service.js";
import { z } from "zod";
import { nonBlankStringSchema, restApiDomainSchema } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const routesTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_route_query",
    /** 客户端展示标题。 */
    title: "Query WordPress REST API routes",
    /** 调用条件和操作说明。 */
    description: "Live REST metadata. Choose domain or client. Listed methods do not imply permission.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "public-or-authenticated",
    /** 查询支持文本查找和详情级别，由领域服务处理详情。 */
    query: "domain",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      /** 匿名模式的目标裸域名，与 client 二选一。 */
      domain: restApiDomainSchema.optional().describe("Anonymous HTTPS hostname, e.g. example.com."),
      /** 认证模式使用已保存客户的站点地址和凭据。 */
      client: nonBlankStringSchema.optional().describe("Saved connection. Omit domain."),
      /** 要读取元数据的 REST 路径。 */
      apiPath: nonBlankStringSchema.optional().describe("Default wp-json. Example: wp/v2/posts."),
      /** 用于筛选列表的搜索文本。 */
      search: nonBlankStringSchema.optional().describe("Route, namespace or field name."),
      /** 从零开始的查询偏移量。 */
      offset: z.number().int().nonnegative().optional().describe("Default 0."),
      /** 本次最多返回的条目数。 */
      limit: z.number().int().min(1).optional().describe("Default 20."),
      /** 显式选择需要披露的目录，省略时只返回当前层级概览。 */
      section: z
        .enum(["routes", "arguments", "fields"])
        .optional()
        .describe("routes at root, arguments/fields at a specific path."),
      /** 按业务 HTTP 方法筛选参数，不改变读取元数据使用的 OPTIONS 方法。 */
      httpMethod: z
        .string()
        .regex(/^[A-Za-z]+$/)
        .optional()
        .describe("Filter arguments by method."),
      /** 精确选择顶层参数或字段，完整模式保留其所有嵌套约束。 */
      names: z.array(nonBlankStringSchema).min(1).optional().describe("Exact top-level names."),
      /** 单字段完整定义内部的嵌套路径，返回完整子树及祖先约束。 */
      propertyPath: z
        .array(nonBlankStringSchema)
        .min(1)
        .max(20)
        .optional()
        .describe("Nested path. Requires one name, full=true and fields/arguments."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(getApiRoute),
  },
] as const satisfies readonly ToolDefinition[];
