import { queryStoredClients, type StoredClientQueryInput } from "../../../accounts/index.js";

import { z } from "zod";
import { nonBlankStringSchema } from "../../schemas/common.js";
import type { ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const clientsTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_client_query",
    /** 客户端展示标题。 */
    title: "Query wp-api clients",
    /** 调用条件和操作说明。 */
    description:
      "List every saved wp-api client's public name and site URL, or get one client by name. Credentials are never returned.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    /** 连接解析方式。 */
    connection: "local",
    /** 查询支持文本查找和详情级别，由协议层处理详情。 */
    query: "standard",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      /** 选择全部列表或按名称读取单个客户端。 */
      operation: z
        .enum(["list", "get"])
        .describe("Query operation. list returns all clients; get returns one client by name."),
      /** 目标名称。 */
      name: nonBlankStringSchema.optional().describe("Required only for operation=get; not accepted by list."),
    }),
    /** 调用对应的领域服务。 */
    handler: (input, context) => queryStoredClients(input as unknown as StoredClientQueryInput, context),
  },
] as const satisfies readonly ToolDefinition[];
