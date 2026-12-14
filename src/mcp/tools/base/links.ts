import { queryLinks, replaceLinks } from "../../../features/base/links/service.js";
import { z } from "zod";
import { globalInputShape } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const linksTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_link_query",
    /** 客户端展示标题。 */
    title: "Query links in WordPress content",
    /** 调用条件和操作说明。 */
    description: "List and filter links in editable registered content resources.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 支持在本次响应中查找文本。 */
    supportsFind: true,
    /** 构造本工具的请求参数。 */
    inputSchema: (resources) => ({
      ...globalInputShape,
      /** 当前拓展范围内允许的资源名称。 */
      resource: resources.postResourceSchema,
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().describe("Resource ID."),
      /** 从零开始的查询偏移量。 */
      offset: z.number().int().nonnegative().optional().describe("Zero-based result offset."),
      /** 本次最多返回的条目数。 */
      limit: z.number().int().min(1).optional().describe("Maximum links; follow nextOffset."),
      /** 新增或匹配的链接锚文本。 */
      text: z.string().min(1).optional().describe("Optional exact anchor-text filter."),
      /** 新增或匹配的链接地址。 */
      href: z.string().min(1).optional().describe("Optional exact URL filter."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(queryLinks),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_link_replace",
    /** 客户端展示标题。 */
    title: "Replace links in WordPress content",
    /** 调用条件和操作说明。 */
    description: "Add, update, or remove links in editable registered content resources.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: (resources) => ({
      ...globalInputShape,
      /** 选择要执行的操作。 */
      operation: z.enum(["add", "update", "remove"]).describe("Link write operation."),
      /** 当前拓展范围内允许的资源名称。 */
      resource: resources.postResourceSchema,
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().describe("Resource ID."),
      /** 新增或匹配的链接锚文本。 */
      text: z.string().min(1).optional().describe("Add text or optional update/remove anchor filter."),
      /** 新增或匹配的链接地址。 */
      href: z.string().min(1).optional().describe("Add URL or existing update/remove URL."),
      /** 用于替换的链接地址。 */
      newHref: z.string().min(1).optional().describe("Update replacement URL."),
      /** 用于替换的锚文本。 */
      newText: z.string().min(1).optional().describe("Update replacement anchor text."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(replaceLinks),
  },
] as const satisfies readonly ToolDefinition[];
