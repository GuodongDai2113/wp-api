import { querySettings, updateSettings } from "../../../services/base/settings/service.js";
import { z } from "zod";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const settingsTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_settings_query",
    /** 客户端展示标题。 */
    title: "Query WordPress settings",
    /** 调用条件和操作说明。 */
    description: "Read site settings. Requires permission to manage settings.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 查询支持文本查找和详情级别，由协议层处理详情。 */
    query: "standard",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({}),
    /** 调用对应的领域服务。 */
    handler: remote(querySettings),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_settings_update",
    /** 客户端展示标题。 */
    title: "Update WordPress settings",
    /** 调用条件和操作说明。 */
    description: "Update only the supplied settings using native REST keys.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      /** 非空设置对象，允许原生设置和站点公开的 JSON 字段。 */
      data: z
        .record(z.string(), z.unknown())
        .refine((value) => Object.keys(value).length > 0, "Provide at least one setting.")
        .describe("E.g. {posts_per_page: 10}."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(updateSettings),
  },
] as const satisfies readonly ToolDefinition[];
