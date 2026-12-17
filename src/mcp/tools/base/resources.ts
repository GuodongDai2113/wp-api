import {
  POST_ORDER_FIELDS,
  TERM_ORDER_FIELDS,
  createResources,
  deleteResources,
  queryResource,
  updateResources,
} from "../../../services/base/resources/service.js";
import { resolveResourceTarget } from "../../../services/base/resources/definitions.js";

import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import type { WpApiToolInput } from "../../types.js";
import type { resourceSchemas } from "../../schemas/resources.js";
import { z } from "zod";
import { fieldsSchema } from "../../schemas/fields.js";
import { nonBlankStringSchema, globalInputShape, deleteInputShape, upsertInputShape } from "../../schemas/common.js";
import { remote, upsert, type ToolDefinition } from "../../registry/definition.js";

/** 集合筛选只接受非空正整数列表，防止空条件扩大范围。 */
const filterIds = z.array(z.number().int().positive()).min(1);

/** Post 类型资源 create/update 使用的输入字段。 */
const postResourceBodyShape = {
  /** 站点所在地的发布时间。 */
  date: nonBlankStringSchema.optional().describe("Site-local ISO datetime. Omit dateGmt."),
  /** UTC 发布时间。 */
  dateGmt: nonBlankStringSchema.optional().describe("UTC ISO date-time. Omit date."),
  /** 按注册的分类法名称更新关联，空数组清空该分类法。 */
  taxonomies: z.record(z.array(z.number().int().positive())).optional().describe("Taxonomy slug to IDs. [] clears."),
  /** 标签编号，空数组清空关联。 */
  tags: z.array(z.number().int().positive()).optional().describe("Tag IDs. [] clears."),
  /** 层级文章类型的父级编号。 */
  parent: z.number().int().nonnegative().optional().describe("Hierarchical only. 0 clears."),
  /** 页面及支持该属性的文章类型的排序值。 */
  menuOrder: z.number().int().optional(),
  /** 对象标题。 */
  title: z.string().optional(),
  /** 对象的固定链接别名。 */
  slug: z.string().optional(),
  /** 对象的状态值。 */
  status: z.string().optional(),
  /** 内容摘要。 */
  excerpt: z.string().optional(),
  /** 直接提交的正文。 */
  content: z.string().optional(),
  /** 从本地文件读取的正文。 */
  contentFile: z.string().optional().describe("Server-local content path."),
  // 是否在上传前把解析出的 HTML 正文转换为 Gutenberg 区块标记。
  gutenberg: z.boolean().optional().describe("Convert HTML to Gutenberg blocks."),
  /** 特色图片附件标识，零表示清除。 */
  featuredMedia: z.number().int().nonnegative().optional().describe("Attachment ID. 0 clears."),
  /** 分类标识列表，空数组清除关联。 */
  categories: z.array(z.number().int().positive()).optional().describe("Category IDs. [] clears."),
  /** 已注册的 REST 元数据字段。 */
  meta: z
    .record(z.unknown())
    .optional()
    .describe("Registered keys only. Omitted keys stay, null deletes, arrays replace."),
  /** 本地元数据 JSON 文件，不可与内联元数据同时使用。 */
  metaFile: nonBlankStringSchema.optional().describe("Full REST meta JSON file instead of meta."),
};

/** Taxonomy 类型资源 create/update 使用的输入字段。 */
const taxonomyResourceBodyShape = {
  /** 目标名称。 */
  name: z.string().optional().describe("Required on create."),
  /** 对象的固定链接别名。 */
  slug: z.string().optional(),
  /** 对象的描述内容。 */
  description: z.string().optional(),
  /** 父对象标识，零表示顶级。 */
  parent: z.number().int().nonnegative().optional().describe("Hierarchical only. 0 clears."),
  /** 已注册的 REST 元数据字段。 */
  meta: z
    .record(z.unknown())
    .optional()
    .describe("Registered keys only. Omitted keys stay, null deletes, arrays replace."),
  /** 本地元数据 JSON 文件，不可与内联元数据同时使用。 */
  metaFile: nonBlankStringSchema.optional().describe("Full REST meta JSON file instead of meta."),
};

/** 创建同一资源族的三个工具，复用分页和批量参数，分别限制实体字段。 */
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
  function adapt<Input>(service: (client: WordPressClient, input: Input) => unknown, collection = false) {
    const run = remote(service);
    return (client: WordPressClient, input: WpApiToolInput) => {
      const { postType, taxonomy, ...args } = input;
      const target = post ? resolveResourceTarget("post", postType) : resolveResourceTarget("taxonomy", taxonomy);
      if (!collection) return run(client, { ...args, target });
      const { perPage, hideEmpty, orderBy, modifiedBefore, modifiedAfter, parentExclude, authorExclude, ...rest } =
        args;
      return run(client, {
        ...rest,
        target,
        /** 将工具参数 perPage 转换为 REST 字段。 */ per_page: perPage,
        /** 将工具参数 hideEmpty 转换为 REST 字段。 */ hide_empty: hideEmpty,
        /** 将工具参数 orderBy 转换为 REST 字段。 */ orderby: orderBy,
        /** 将工具参数 modifiedBefore 转换为 REST 字段。 */ modified_before: modifiedBefore,
        /** 将工具参数 modifiedAfter 转换为 REST 字段。 */ modified_after: modifiedAfter,
        /** 将工具参数 parentExclude 转换为 REST 字段。 */ parent_exclude: parentExclude,
        /** 将工具参数 authorExclude 转换为 REST 字段。 */ author_exclude: authorExclude,
      });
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
      /** 查询支持文本查找和详情级别，由协议层处理详情。 */
      query: "standard",
      /** 构造本工具的请求参数。 */
      inputSchema: (resources) => ({
        ...globalInputShape,
        /** 精确选择返回实体字段，优先于概览和完整模式，不影响导出文件。 */
        fields: fieldsSchema,
        /** 选择计数、分页列表或按 ID 读取。 */
        operation: z.enum(["count", "list", "get"]),
        /** 选择资源类型及名称。 */
        ...selector(resources),
        /** 精确匹配一个或多个别名。 */
        slug: z.union([nonBlankStringSchema, z.array(nonBlankStringSchema).min(1)]).optional(),
        /** 用于列表和计数的搜索文本。 */
        search: z.string().optional(),
        /** 限定结果中的对象标识。 */
        include: filterIds.optional(),
        /** 排除指定记录。 */
        exclude: filterIds.optional(),
        /** 文章和分类项共用的排序方向。 */
        order: z.enum(["asc", "desc"]).optional(),
        /** 仅层级资源允许按父级筛选，零表示顶级。 */
        parent: z.number().int().nonnegative().optional().describe("Hierarchical only. 0 for roots."),
        ...(post
          ? {
              /** 只返回指定作者的文章。 */
              author: z.union([z.number().int().positive(), filterIds]).optional(),
              /** 按分类编号筛选，仅适用于已注册分类字段的文章类型。 */
              categories: filterIds.optional(),
              /** 按标签编号筛选，仅适用于已注册标签字段的文章类型。 */
              tags: filterIds.optional(),
              /** 文章类型对应的原生排序字段。 */
              orderBy: z.enum(POST_ORDER_FIELDS).optional(),
              /** 排除指定作者的文章。 */
              authorExclude: filterIds.optional(),
              /** 过滤掉指定父级的页面或层级文章。 */
              parentExclude: filterIds.optional(),
              /** 按注册的分类法标识筛选。 */
              taxonomies: z.record(filterIds).optional(),
              /** 修改时间下限。 */
              modifiedAfter: nonBlankStringSchema.optional(),
              /** 修改时间上限。 */
              modifiedBefore: nonBlankStringSchema.optional(),
              /** 按 ISO 日期时间筛选在指定时间之后发布的文章。 */
              after: nonBlankStringSchema.optional(),
              /** 按 ISO 日期时间筛选在指定时间之前发布的文章。 */
              before: nonBlankStringSchema.optional(),
              /** 对象的状态值。 */
              status: z.union([nonBlankStringSchema, z.array(nonBlankStringSchema).min(1)]).optional(),
            }
          : {
              /** 分类项支持的原生排序字段。 */
              orderBy: z.enum(TERM_ORDER_FIELDS).optional(),
              /** 限定关联指定文章的分类项。 */
              post: z.number().int().positive().optional(),
              /** 是否隐藏未关联任何对象的分类项。 */
              hideEmpty: z.boolean().optional(),
            }),
        /** 单个目标对象的标识。 */
        id: z.number().int().positive().optional().describe("Required for get only."),
        /** 读取公开视图或编辑视图。 */
        context: z
          .enum(["view", "edit"])
          .optional()
          .describe("Get only. edit requires permission for raw content and edit-only meta."),
        /** 从一开始的列表页码。 */
        page: z.number().int().positive().optional(),
        /** 每页条目数。 */
        perPage: z.number().int().min(1).max(100).optional().describe("Default 20."),
        /** 导出结果的本地 JSON 文件路径。 */
        outputFile: nonBlankStringSchema.optional().describe("List only. Export all pages as [{id,data}] JSON."),
        /** 仅导出模式省略内联预览，避免重复读取第一页。 */
        exportOnly: z.boolean().optional().describe("Requires outputFile. Skip preview."),
        /** 允许成功导出后替换现有文件。 */
        overwrite: z.boolean().optional().describe("Atomically replace outputFile on success."),
      }),
      /** 调用对应的领域服务。 */
      handler: adapt(queryResource, true),
    },
    {
      /** 工具的协议名称。 */
      name: `wp_${family}_upsert` as const,
      /** 文件校验用于批量导入。 */
      localPath: "jsonFile",
      /** 标记共用服务的回执操作。 */
      resourceMutation: "upsert",
      /** 客户端展示标题。 */
      title: `Upsert WordPress ${label}`,
      /** 调用条件和操作说明。 */
      description: `Create or update a ${label} or a batch via WordPress batch/v1.`,
      /** 操作的副作用与重试提示。 */
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      /** 连接解析方式。 */
      connection: "authenticated",
      /** 构造本工具的请求参数。 */
      inputSchema: (resources) => ({
        ...globalInputShape,
        /** 选择资源类型及名称。 */
        ...selector(resources),
        ...upsertInputShape(dataSchema),
      }),
      /** 调用对应的领域服务。 */
      handler: upsert(adapt(createResources), adapt(updateResources)),
    },
    {
      /** 工具的协议名称。 */
      name: `wp_${family}_delete` as const,
      /** 标记共用服务的回执操作。 */
      resourceMutation: "delete",
      /** 客户端展示标题。 */
      title: `Delete WordPress ${label}`,
      /** 调用条件和操作说明。 */
      description: post
        ? "Trash posts or pages by id or ids. Set force=true to delete permanently."
        : "Permanently delete taxonomy terms by id or ids. No trash.",
      /** 操作的副作用与重试提示。 */
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      /** 连接解析方式。 */
      connection: "authenticated",
      /** 构造本工具的请求参数。 */
      inputSchema: (resources) => ({
        ...globalInputShape,
        /** 选择资源类型及名称。 */
        ...selector(resources),
        ...deleteInputShape,
        ...(post
          ? {
              /** 仅文章和页面允许选择跳过回收站。 */
              force: z.boolean().optional(),
            }
          : {}),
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
