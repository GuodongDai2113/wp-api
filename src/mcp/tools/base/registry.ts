import { z } from "zod";
import { queryRegistry } from "../../../features/base/resources/registry.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";
import { globalInputShape } from "../../schemas/common.js";

/** 查询当前站点的注册目录，与本地字段模式及路由元数据分别提供。 */
export const registryTools = [
  {
    /** 对外工具名称。 */
    name: "wp_registry_query",
    /** 客户端展示标题。 */
    title: "Query WordPress registries",
    /** 说明远端发现与本地注册之间的边界。 */
    description:
      "Read live post types, taxonomies or post statuses. Discovery does not enable unregistered MCP targets.",
    /** 只读查询可重复执行。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 使用当前站点的已保存连接。 */
    connection: "authenticated",
    /** 查询支持文本查找和详情级别，由协议层处理详情。 */
    query: "standard",
    /** 注册目录支持列表和单条读取。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 目录名称。 */
      resource: z.enum(["postTypes", "taxonomies", "statuses"]),
      /** 列出全部或指定标识读取。 */
      operation: z.enum(["list", "get"]),
      /** 选择已注册的类型、分类法或状态。 */
      name: z
        .string()
        .regex(/^[a-zA-Z0-9_-]+$/)
        .optional()
        .describe("Required only for get, e.g. post, post_tag or publish."),
      /** 请求远程目录的上下文。 */
      context: z.enum(["view", "edit"]).optional(),
    }),
    /** 调用只读目录服务。 */
    handler: remote(queryRegistry),
  },
] as const satisfies readonly ToolDefinition[];
