import { queryPackages } from "../../../services/base/packages/service.js";
import { z } from "zod";
import { collectionQuery, listOrGet, nonBlankStringSchema, packageTypeSchema } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const packagesTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_packages_query",
    /** 客户端展示标题。 */
    title: "Query WordPress packages",
    /** 调用条件和操作说明。 */
    description: "List plugins or themes with versions and status. Use full for metadata or get by package.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 查询支持文本查找和详情级别，由协议层处理详情。 */
    query: "standard",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      /** 选择软件包列表或单条读取。 */
      operation: listOrGet,
      /** 要查询的 WordPress 软件包类型。 */
      packageType: packageTypeSchema,
      /** get 操作必填的插件文件标识或主题 stylesheet。 */
      package: nonBlankStringSchema.optional(),
      /** 列表筛选条件与分页。 */
      query: collectionQuery({
        /** 可选的激活状态筛选。 */
        status: z.enum(["active", "inactive"]).optional(),
        /** 插件搜索文本，主题查询不接受此条件。 */
        search: z.string().optional().describe("Plugins only."),
      }),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(queryPackages),
  },
] as const satisfies readonly ToolDefinition[];
