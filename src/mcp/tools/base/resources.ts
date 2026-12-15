import {
  POST_ORDER_FIELDS,
  createResources,
  deleteResources,
  queryResource,
  updateResources,
} from "../../../features/base/resources/service.js";
import { resolveResourceTarget } from "../../../features/base/resources/definitions.js";
import type { WordPressClient } from "../../../core/index.js";
import type { WpApiToolInput } from "../../types.js";
import type { resourceSchemas } from "../../schemas/resources.js";
import { z } from "zod";
import { fieldsSchema } from "../../schemas/fields.js";
import { nonBlankStringSchema, globalInputShape, isValidPerPage } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 集合筛选只接受非空正整数列表，防止空条件扩大范围。 */
const filterIds = z.array(z.number().int().positive()).min(1);

/** Post 类型资源 create/update 使用的输入字段。 */
const postResourceBodyShape = {
  /** 站点所在地的发布时间。 */
  date: nonBlankStringSchema.optional().describe("Site-local ISO date-time, e.g. 2026-12-15T09:00:00. Omit dateGmt."),
  /** UTC 发布时间。 */
  dateGmt: nonBlankStringSchema.optional().describe("UTC ISO date-time. Omit date."),
  /** 标签编号，空数组清空关联。 */
  tags: z
    .array(z.number().int().positive())
    .optional()
    .describe("Tag IDs for posts or registered tag fields. [] clears tags."),
  /** 层级文章类型的父级编号。 */
  parent: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Pages or hierarchical post types only. 0 clears the parent."),
  /** 页面及支持该属性的文章类型的排序值。 */
  menuOrder: z.number().int().optional().describe("Page order for pages or supported post types."),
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

/** 创建同一资源族的四个工具，复用分页和批量参数，分别限制实体字段。 */
function createResourceTools<T extends "post" | "term">(family: T) {
  const post = family === "post";
  const label = post ? "post or page" : "taxonomy term";
  const dataSchema = post ? z.object(postResourceBodyShape).strict() : z.object(taxonomyResourceBodyShape).strict();

  /** 根据当前实例的拓展范围选择唯一的资源标识参数。 */
  function selector(resources: ReturnType<typeof resourceSchemas>): z.ZodRawShape {
    return post
      ? {
          /** 原生文章类型或拓展注册的自定义文章类型。 */
          postType: resources.postTypeSchema,
        }
      : {
          /** 目标分类项所属分类法。 */
          taxonomy: resources.taxonomySchema,
        };
  }

  /** 将协议参数转换为共用服务的内部目标，调用方不能覆盖该目标。 */
  function adapt<Input>(service: (client: WordPressClient, input: Input) => unknown) {
    const run = remote(service);
    return (client: WordPressClient, input: WpApiToolInput) => {
      const { postType, taxonomy, ...args } = input;
      const target = post ? resolveResourceTarget("post", postType) : resolveResourceTarget("taxonomy", taxonomy);
      return run(client, { ...args, target });
    };
  }

  return [
    {
      /** 工具的协议名称。 */
      name: `wp_${family}_query` as const,
      /** 文件校验用于列表导出。 */
      localPath: "listOutput",
      /** 客户端展示标题。 */
      title: `Query WordPress ${label}`,
      /** 调用条件和操作说明。 */
      description: `Count, list or get a WordPress ${label}. Use fields or full for custom data. List can export all matches for batch update or create.`,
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
          .describe(
            "Query operation. count returns totals, list returns one page, and get returns one resource by id.",
          ),
        /** 选择资源类型及名称。 */
        ...selector(resources),
        /** 精确匹配一个或多个别名。 */
        slug: z
          .union([nonBlankStringSchema, z.array(nonBlankStringSchema).min(1)])
          .optional()
          .describe("Exact slug or slugs for list or count."),
        /** 用于筛选列表的搜索文本。 */
        search: z.string().optional().describe("Search text for count or list."),
        /** 限定结果中的对象标识。 */
        include: z
          .array(z.number().int().positive())
          .optional()
          .describe("Optional resource ID whitelist for count or list."),
        ...(post
          ? {
              /** 只返回指定作者的文章。 */
              author: z.union([z.number().int().positive(), filterIds]).optional(),
              /** 按分类编号筛选。 */
              categories: filterIds.optional().describe("Category IDs for supported post types."),
              /** 按标签编号筛选。 */
              tags: filterIds.optional().describe("Tag IDs for supported post types."),
              /** 返回结果的排序方向。 */
              order: z.enum(["asc", "desc"]).optional(),
              /** WordPress 原生排序字段。 */
              orderBy: z.enum(POST_ORDER_FIELDS).optional(),
              /** 排除指定文章编号。 */
              exclude: filterIds.optional(),
              /** 发布时间下限。 */
              after: nonBlankStringSchema.optional().describe("Published after this ISO date-time."),
              /** 发布时间上限。 */
              before: nonBlankStringSchema.optional().describe("Published before this ISO date-time."),
              /** 对象的状态值。 */
              status: z.string().optional().describe("Post status filter for count or list."),
            }
          : {
              /** taxonomy 父级筛选，0 表示仅查询顶级术语。 */
              parent: z
                .number()
                .int()
                .nonnegative()
                .optional()
                .describe("Hierarchical taxonomies only; 0 selects top-level terms."),
              /** taxonomy 查询是否隐藏空术语。 */
              hideEmpty: z.boolean().optional().describe("Hide terms with no assigned objects."),
            }),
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
      handler: adapt(queryResource),
    },
    {
      /** 工具的协议名称。 */
      name: `wp_${family}_create` as const,
      /** 文件校验用于批量导入。 */
      localPath: "jsonFile",
      /** 标记共用服务的回执操作。 */
      resourceMutation: "create",
      /** 客户端展示标题。 */
      title: `Create WordPress ${label}`,
      /** 调用条件和操作说明。 */
      description: `Create one ${label} from data or many from a JSON object-array file processed through WordPress batch/v1.`,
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
        ...selector(resources),
        /** 单项写入的业务字段。 */
        data: dataSchema.optional().describe("Single-create JSON object. Mutually exclusive with jsonFile."),
        /** 批量操作读取的本地 JSON 文件路径。 */
        jsonFile: nonBlankStringSchema
          .optional()
          .describe("Batch JSON file containing an array of {data, id?} objects. Mutually exclusive with data."),
      }),
      /** 调用对应的领域服务。 */
      handler: adapt(createResources),
    },
    {
      /** 工具的协议名称。 */
      name: `wp_${family}_update` as const,
      /** 文件校验用于批量导入。 */
      localPath: "jsonFile",
      /** 标记共用服务的回执操作。 */
      resourceMutation: "update",
      /** 客户端展示标题。 */
      title: `Update WordPress ${label}`,
      /** 调用条件和操作说明。 */
      description: `Update one ${label} from id and data or many from a JSON object-array file processed through WordPress batch/v1.`,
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
        ...selector(resources),
        /** 单个目标对象的标识。 */
        id: z.number().int().positive().optional().describe("Single-update resource ID. Must be provided with data."),
        /** 单项写入的业务字段。 */
        data: dataSchema.optional().describe("Single-update JSON object. Must be provided with id."),
        /** 批量操作读取的本地 JSON 文件路径。 */
        jsonFile: nonBlankStringSchema
          .optional()
          .describe("Batch JSON file containing an array of {id,data} objects. Mutually exclusive with id and data."),
      }),
      /** 调用对应的领域服务。 */
      handler: adapt(updateResources),
    },
    {
      /** 工具的协议名称。 */
      name: `wp_${family}_delete` as const,
      /** 文件校验用于批量导入。 */
      localPath: "jsonFile",
      /** 标记共用服务的回执操作。 */
      resourceMutation: "delete",
      /** 客户端展示标题。 */
      title: `Delete WordPress ${label}`,
      /** 调用条件和操作说明。 */
      description: `Delete one ${label} by id or many from a JSON object-array file. Batch deletion uses WordPress batch/v1.${post ? "" : " Requires force=true for permanent deletion."}`,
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
        ...selector(resources),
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
        force: post
          ? z.boolean().optional().describe("Force permanent deletion.")
          : z.literal(true).describe("Confirm permanent term deletion."),
      }),
      /** 调用对应的领域服务。 */
      handler: adapt(deleteResources),
    },
  ] as const satisfies readonly ToolDefinition[];
}

/** 文章、页面和拓展文章类型共用的协议工具。 */
export const postsTools = createResourceTools("post");
/** 原生及拓展分类法下的分类项工具。 */
export const termsTools = createResourceTools("term");
