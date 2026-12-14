import { getApiRoute } from "../../../features/base/router/service.js";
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
    description:
      "Query live REST metadata: domain uses anonymous HTTPS; client uses saved credentials and its configured site URL. MCP filters and summarizes routes, arguments and fields. Declared methods are not proof of permission to execute them. Use full for exact definitions.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "public-or-authenticated",
    /** 支持在本次响应中查找文本。 */
    supportsFind: true,
    /** 由领域服务按详情级别生成结果。 */
    acceptsDetail: true,
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      /** 匿名模式的目标裸域名，与 client 二选一。 */
      domain: restApiDomainSchema
        .optional()
        .describe(
          "Anonymous mode (default): bare domain such as example.com. Required unless client is provided; mutually exclusive with client.",
        ),
      /** 认证模式使用已保存客户的站点地址和凭据。 */
      client: nonBlankStringSchema
        .optional()
        .describe("Saved client name: query metadata with its credentials. Omit domain."),
      /** 要读取元数据的 REST 路径。 */
      apiPath: nonBlankStringSchema
        .optional()
        .describe(
          "REST path beginning with wp-json, for example wp-json, or wp-json/wp/v2/posts. Defaults to wp-json. The shorter wp/v2/posts form is also accepted.",
        ),
      /** 用于筛选列表的搜索文本。 */
      search: nonBlankStringSchema
        .optional()
        .describe("Case-insensitive route/namespace or selected argument/field name filter."),
      /** 从零开始的查询偏移量。 */
      offset: z.number().int().nonnegative().optional().describe("Directory offset; default 0."),
      /** 本次最多返回的条目数。 */
      limit: z.number().int().min(1).optional().describe("Directory page size; default 20."),
      /** 显式选择需要披露的目录，省略时只返回当前层级概览。 */
      section: z
        .enum(["routes", "arguments", "fields"])
        .optional()
        .describe("routes: root directory; arguments/fields: specific apiPath directory. Omit for overview."),
      /** 按业务 HTTP 方法筛选参数，不改变读取元数据使用的 OPTIONS 方法。 */
      httpMethod: z
        .string()
        .regex(/^[A-Za-z]+$/)
        .optional()
        .describe("Filter arguments by HTTP method, e.g. POST; not the metadata request method."),
      /** 精确选择顶层参数或字段，完整模式保留其所有嵌套约束。 */
      names: z
        .array(nonBlankStringSchema)
        .min(1)
        .optional()
        .describe(
          "Exact top-level argument/field names. Combine with detail=full to read their complete nested definitions.",
        ),
      /** 单字段完整定义内部的嵌套路径，返回完整子树及祖先约束。 */
      propertyPath: z
        .array(nonBlankStringSchema)
        .min(1)
        .max(20)
        .optional()
        .describe(
          "Nested property names inside one selected name; requires detail=full and fields/arguments. Array items are traversed automatically; ancestor constraints are preserved.",
        ),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(getApiRoute),
  },
] as const satisfies readonly ToolDefinition[];
