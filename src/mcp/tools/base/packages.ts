import { queryPackages } from "../../../features/base/packages/service.js";
import { z } from "zod";
import { nonBlankStringSchema, globalInputShape, packageTypeSchema } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const packagesTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_packages_query",
    /** 客户端展示标题。 */
    title: "Query WordPress packages",
    /** 调用条件和操作说明。 */
    description: "List installed plugins or themes, or get one package by identifier.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 支持在本次响应中查找文本。 */
    supportsFind: true,
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择软件包列表或单条读取。 */
      operation: z.enum(["list", "get"]),
      /** 要查询的 WordPress 软件包类型。 */
      packageType: packageTypeSchema,
      /** get 操作必填的插件文件标识或主题 stylesheet。 */
      package: nonBlankStringSchema.optional(),
      /** 可选的激活状态筛选。 */
      status: z.enum(["active", "inactive"]).optional().describe("Optional activation status filter."),
      /** 插件搜索文本，主题查询会忽略。 */
      search: z.string().optional().describe("Optional plugin search text; ignored for themes."),
      /** 列表页码，从 1 开始。 */
      page: z.number().int().positive().optional(),
      /** 每页软件包数量，范围 1 至 100。 */
      perPage: z.number().int().min(1).max(100).optional(),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(queryPackages),
  },
] as const satisfies readonly ToolDefinition[];
