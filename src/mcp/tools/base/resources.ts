import {
  createResources,
  deleteResources,
  queryResource,
  updateResources,
} from "../../../features/base/resources/service.js";
import { z } from "zod";
import { fieldsSchema } from "../../schemas/fields.js";
import { nonBlankStringSchema, globalInputShape, isValidPerPage } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** Post 类型资源 create/update 使用的输入字段。 */
const postResourceBodyShape = {
  /** 对象标题。 */
  title: z.string().optional().describe("Content resource title."),
  /** 对象的固定链接别名。 */
  slug: z.string().optional().describe("Resource slug."),
  /** 对象的状态值。 */
  status: z.string().optional().describe("Content resource status."),
  /** 内容摘要。 */
  excerpt: z.string().optional().describe("Content resource excerpt."),
  /** 直接提交的正文。 */
  content: z.string().optional().describe("Content resource body content."),
  /** 从本地文件读取的正文。 */
  contentFile: z.string().optional().describe("Local content file path readable by the MCP server process."),
  // 是否在上传前把解析出的 HTML 正文转换为 Gutenberg 区块标记。
  gutenberg: z
    .boolean()
    .optional()
    .describe("Convert resolved HTML content to WordPress Gutenberg block markup before upload."),
  /** 特色图片附件标识，零表示清除。 */
  featuredMedia: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Featured media attachment ID; use 0 to clear the current featured image."),
  /** 分类标识列表，空数组清除关联。 */
  categories: z
    .array(z.number().int().positive())
    .optional()
    .describe(
      "Category IDs mapped by the registered resource configuration; an empty array clears assignments. Only supported when a category field is registered.",
    ),
  /** 已注册的 REST 元数据字段。 */
  meta: z
    .record(z.unknown())
    .optional()
    .describe("Registered REST meta: changed keys only; null deletes, arrays replace, omitted keys stay."),
  /** 本地元数据 JSON 文件，不可与内联元数据同时使用。 */
  metaFile: nonBlankStringSchema
    .optional()
    .describe(
      "Local JSON file containing the complete registered WordPress REST meta object. Do not provide together with meta.",
    ),
};

/** Taxonomy 类型资源 create/update 使用的输入字段。 */
const taxonomyResourceBodyShape = {
  /** 目标名称。 */
  name: z.string().optional().describe("Taxonomy term name."),
  /** 对象的固定链接别名。 */
  slug: z.string().optional().describe("Taxonomy term slug."),
  /** 对象的描述内容。 */
  description: z.string().optional().describe("Taxonomy term description."),
  /** 父对象标识，零表示顶级。 */
  parent: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Parent ID for hierarchical taxonomies; use 0 to remove the parent."),
  /** 已注册的 REST 元数据字段。 */
  meta: z
    .record(z.unknown())
    .optional()
    .describe("Registered term meta: changed keys only; null deletes, arrays replace, omitted keys stay."),
  /** 本地元数据 JSON 文件，不可与内联元数据同时使用。 */
  metaFile: nonBlankStringSchema
    .optional()
    .describe(
      "Local JSON file containing the complete registered WordPress REST term meta object. Do not provide together with meta.",
    ),
};

/** 所有已知资源字段的严格 schema；字段是否适用于 target 由领域 handler 精确校验。 */
const resourceDataSchema = z
  .object({
    ...postResourceBodyShape,
    ...taxonomyResourceBodyShape,
  })
  .strict();

/** 本组工具的协议声明和领域处理函数。 */
export const resourcesTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_resource_query",
    /** 客户端展示标题。 */
    title: "Query WordPress resources",
    /** 调用条件和操作说明。 */
    description:
      "Count, list, or get one WordPress resource. Overview lists return identity, status and taxonomy fields; use fields or full for custom data. List mode can export every match to the same JSON object-array format accepted by batch update and create.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 支持在本次响应中查找文本。 */
    supportsFind: true,
    /** 构造本工具的请求参数。 */
    inputSchema: (resources) => ({
      ...globalInputShape,
      /** 精确选择返回实体字段，优先于概览和完整模式，不影响导出文件。 */
      fields: fieldsSchema,
      /** 选择计数、分页列表或按 ID 读取。 */
      operation: z
        .enum(["count", "list", "get"])
        .describe("Query operation. count returns totals, list returns one page, and get returns one resource by id."),
      /** 选择资源类型及名称。 */
      target: resources.resourceTargetSchema,
      /** 用于筛选列表的搜索文本。 */
      search: z.string().optional().describe("Search text for count or list."),
      /** 对象的状态值。 */
      status: z.string().optional().describe("Resource status filter for count or list."),
      /** 限定结果中的对象标识。 */
      include: z
        .array(z.number().int().positive())
        .optional()
        .describe("Optional resource ID whitelist for count or list."),
      /** taxonomy 父级筛选，0 表示仅查询顶级术语。 */
      parent: z.number().int().nonnegative().optional().describe("Taxonomy parent filter; 0 selects top-level terms."),
      /** taxonomy 查询是否隐藏空术语。 */
      hideEmpty: z.boolean().optional().describe("Taxonomy only. Hide terms with no assigned objects."),
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().optional().describe("Required only for operation=get."),
      /** 读取公开视图或编辑视图。 */
      context: z
        .enum(["view", "edit"])
        .optional()
        .describe("Get context. edit exposes raw content and edit-only meta; requires object edit permission."),
      /** 从一开始的列表页码。 */
      page: z.number().int().positive().optional().describe("List page number."),
      /** 每页条目数。 */
      perPage: z
        .number()
        .int()
        .refine(isValidPerPage, "Items per page must be between 1 and 100.")
        .optional()
        .describe("Count page-size basis or list page size, between 1 and 100."),
      /** 导出结果的本地 JSON 文件路径。 */
      outputFile: nonBlankStringSchema
        .optional()
        .describe(
          "List-only JSON output path. Exports [{id,data}] for direct reuse by batch update or create, independently of page and perPage.",
        ),
      /** 仅导出模式省略内联预览，避免重复读取第一页。 */
      exportOnly: z.boolean().optional().describe("List-only. Requires outputFile and skips the preview request."),
      /** 允许成功导出后替换现有文件。 */
      overwrite: z
        .boolean()
        .optional()
        .describe("List-only. Atomically replace an existing outputFile after export succeeds."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(queryResource),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_resource_create",
    /** 客户端展示标题。 */
    title: "Create WordPress resource",
    /** 调用条件和操作说明。 */
    description:
      "Create one resource from data or many resources from a JSON object-array file processed through WordPress batch/v1.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 由领域服务按详情级别生成结果。 */
    acceptsDetail: true,
    /** 构造本工具的请求参数。 */
    inputSchema: (resources) => ({
      ...globalInputShape,
      /** 选择资源类型及名称。 */
      target: resources.resourceTargetSchema,
      /** 单项写入的业务字段。 */
      data: resourceDataSchema
        .optional()
        .describe("Single-create JSON object matching target.type. Mutually exclusive with jsonFile."),
      /** 批量操作读取的本地 JSON 文件路径。 */
      jsonFile: nonBlankStringSchema
        .optional()
        .describe("Batch JSON file containing an array of {data, id?} objects. Mutually exclusive with data."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(createResources),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_resource_update",
    /** 客户端展示标题。 */
    title: "Update WordPress resource",
    /** 调用条件和操作说明。 */
    description:
      "Update one resource from id and data or many resources from a JSON object-array file processed through WordPress batch/v1.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 由领域服务按详情级别生成结果。 */
    acceptsDetail: true,
    /** 构造本工具的请求参数。 */
    inputSchema: (resources) => ({
      ...globalInputShape,
      /** 选择资源类型及名称。 */
      target: resources.resourceTargetSchema,
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().optional().describe("Single-update resource ID. Must be provided with data."),
      /** 单项写入的业务字段。 */
      data: resourceDataSchema
        .optional()
        .describe("Single-update JSON object matching target.type. Must be provided with id."),
      /** 批量操作读取的本地 JSON 文件路径。 */
      jsonFile: nonBlankStringSchema
        .optional()
        .describe("Batch JSON file containing an array of {id,data} objects. Mutually exclusive with id and data."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(updateResources),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_resource_delete",
    /** 客户端展示标题。 */
    title: "Delete WordPress resource",
    /** 调用条件和操作说明。 */
    description:
      "Delete one resource by id or many resources from a JSON object-array file. Batch deletion uses WordPress batch/v1. Taxonomy terms require force=true because they are permanently deleted.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 由领域服务按详情级别生成结果。 */
    acceptsDetail: true,
    /** 构造本工具的请求参数。 */
    inputSchema: (resources) => ({
      ...globalInputShape,
      /** 选择资源类型及名称。 */
      target: resources.resourceTargetSchema,
      /** 单个目标对象的标识。 */
      id: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Single-delete resource ID. Mutually exclusive with jsonFile."),
      /** 批量操作读取的本地 JSON 文件路径。 */
      jsonFile: nonBlankStringSchema
        .optional()
        .describe(
          "Batch JSON file containing an array of {id} objects. Mutually exclusive with id; duplicate IDs are rejected.",
        ),
      /** 确认永久删除资源。 */
      force: z
        .boolean()
        .optional()
        .describe(
          "Force permanent deletion. Required for every taxonomy target because taxonomy terms do not support trash.",
        ),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(deleteResources),
  },
] as const satisfies readonly ToolDefinition[];
