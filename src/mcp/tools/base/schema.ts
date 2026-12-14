import {
  queryWpSchema,
  type SchemaQueryInput,
  getSchemaNames,
  WP_SCHEMA_SECTIONS,
} from "../../../features/base/schema/service.js";
import { z } from "zod";
import type { ToolDefinition } from "../../registry/definition.js";

/** 本组工具的协议声明和领域处理函数。 */
export const schemaTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_schema_query",
    /** 客户端展示标题。 */
    title: "Query WordPress data schema",
    /** 调用条件和操作说明。 */
    description:
      "Read local field definitions, constraints and examples for WordPress resources and enabled extensions.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    /** 连接解析方式。 */
    connection: "local",
    /** 支持在本次响应中查找文本。 */
    supportsFind: true,
    /** 由领域服务按详情级别生成结果。 */
    acceptsDetail: true,
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      /** 本地模式名称，省略时返回目录。 */
      schema: z.enum(getSchemaNames()).optional().describe("Schema name; omitted returns the catalog."),
      /** 指定要读取的模式片段。 */
      section: z
        .enum(WP_SCHEMA_SECTIONS)
        .optional()
        .describe("Select one section of a named schema. Omit to use detail."),
    }),
    /** 调用对应的领域服务。 */
    handler: (input) => queryWpSchema(input as SchemaQueryInput),
  },
] as const satisfies readonly ToolDefinition[];
