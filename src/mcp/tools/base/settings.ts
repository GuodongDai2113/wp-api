import { querySettings, updateSettings } from "../../../services/base/settings/service.js";
import { z } from "zod";
import { globalInputShape } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const settingsTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_settings_query",
    /** 客户端展示标题。 */
    title: "Query WordPress settings",
    /** 调用条件和操作说明。 */
    description:
      "Read site settings through GET /wp/v2/settings. Requires permission to manage site settings; returns fields exposed by the site.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 查询支持文本查找和详情级别，由协议层处理详情。 */
    query: "standard",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({ ...globalInputShape }),
    /** 调用对应的领域服务。 */
    handler: remote(querySettings),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_settings_update",
    /** 客户端展示标题。 */
    title: "Update WordPress settings",
    /** 调用条件和操作说明。 */
    description:
      "Update site settings through POST /wp/v2/settings. Send only changed REST settings in data using native field names. WordPress validates permissions and values. Returns the server response.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 非空设置对象，允许原生设置和站点公开的 JSON 字段。 */
      data: z
        .record(z.unknown())
        .refine((value) => Object.keys(value).length > 0, "Provide at least one setting.")
        .describe(
          "Changed settings, e.g. {title: 'My site', posts_per_page: 10}. Use native REST names; omitted settings are not submitted.",
        ),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(updateSettings),
  },
] as const satisfies readonly ToolDefinition[];
