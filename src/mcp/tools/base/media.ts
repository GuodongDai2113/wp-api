import {
  uploadMedia,
  batchImportMedia,
  queryMedia,
  updateMediaItems,
  deleteMediaItems,
} from "../../../features/base/media/service.js";
import { z } from "zod";
import { fieldsSchema } from "../../schemas/fields.js";
import { nonBlankStringSchema, globalInputShape } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 媒体更新允许提交的完整字段集合。 */
const mediaDataSchema = z
  .object({
    /** 媒体标题，可显式清空。 */
    title: z.string().optional(),
    /** 媒体替代文本，可显式清空。 */
    altText: z.string().optional(),
    /** 媒体说明文字，可显式清空。 */
    caption: z.string().optional(),
    /** 媒体描述，可显式清空。 */
    description: z.string().optional(),
    /** 媒体别名，由 WordPress 规范化。 */
    slug: z.string().optional(),
    /** 所属文章 ID，0 表示解除关联。 */
    post: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((value) => value !== undefined), "At least one media field is required.");

/** 单个媒体上传条目的字段结构。 */
const mediaUploadItemSchema = z
  .object({
    /** 服务端允许目录内的本地媒体路径。 */
    filePath: nonBlankStringSchema,
    /** 创建附件时关联的文章 ID，0 表示不关联。 */
    post: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    /** 附件标题。 */
    title: z.string().optional(),
    /** 附件替代文本。 */
    altText: z.string().optional(),
    /** 附件说明文字。 */
    caption: z.string().optional(),
    /** 附件描述。 */
    description: z.string().optional(),
  })
  .strict();

/** 按单文件上传契约调用媒体服务。 */
const singleUpload = remote(uploadMedia);
/** 按批量上传契约调用媒体服务。 */
const batchUpload = remote(batchImportMedia);

/** 本组工具的协议声明和领域处理函数。 */
export const mediaTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_media_query",
    /** 客户端展示标题。 */
    title: "Query WordPress media",
    /** 调用条件和操作说明。 */
    description:
      "List filtered media with pagination or get one attachment by ID. Overview lists include URLs and original dimensions; use fields or full for custom data or generated sizes.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 支持在本次响应中查找文本。 */
    supportsFind: true,
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 精确选择返回实体字段，优先于概览和完整模式，不影响导出文件。 */
      fields: fieldsSchema,
      /** 选择分页列表或按 ID 读取。 */
      operation: z.enum(["list", "get"]),
      /** get 操作必填的附件 ID。 */
      mediaId: z.number().int().positive().optional(),
      /** get 操作返回展示字段或可编辑原始字段。 */
      context: z.enum(["view", "edit"]).optional(),
      /** 列表页码，从 1 开始。 */
      page: z.number().int().positive().optional(),
      /** 单页附件数量，默认 20。 */
      perPage: z.number().int().min(1).max(100).optional().describe("Page size; default 20."),
      /** 媒体搜索文本。 */
      search: z.string().optional(),
      /** 包含的附件 ID 列表。 */
      include: z.array(z.number().int().positive()).optional(),
      /** 排除的附件 ID 列表。 */
      exclude: z.array(z.number().int().positive()).optional(),
      /** 限定所属文章，0 表示未关联文章。 */
      parent: z.number().int().nonnegative().optional().describe("Parent post ID; 0 selects unattached media."),
      /** WordPress 媒体大类。 */
      mediaType: z.enum(["image", "video", "audio", "application", "text"]).optional(),
      /** 精确的媒体 MIME 类型。 */
      mimeType: z.string().optional().describe("MIME type, e.g. image/webp."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(queryMedia),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_media_update",
    /** 客户端展示标题。 */
    title: "Update WordPress media",
    /** 调用条件和操作说明。 */
    description:
      "Update one attachment or up to 100 attachments. Provide mediaId with data for one item, or items for a batch.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 要更新的附件 ID。 */
      mediaId: z.number().int().positive().optional(),
      /** 本次要修改的非空元数据集合。 */
      data: mediaDataSchema.optional(),
      /** 批量更新条目，和单条参数互斥。 */
      items: z
        .array(
          z
            .object({
              /** 要更新的附件 ID。 */
              mediaId: z.number().int().positive(),
              /** 当前附件要更新的字段。 */
              data: mediaDataSchema,
            })
            .strict(),
        )
        .min(1)
        .max(100)
        .optional(),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(updateMediaItems),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_media_delete",
    /** 客户端展示标题。 */
    title: "Delete WordPress media permanently",
    /** 调用条件和操作说明。 */
    description:
      "Permanently delete one attachment or up to 100 attachments and their files. Provide mediaId or mediaIds and force=true.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 要永久删除的附件 ID。 */
      mediaId: z.number().int().positive().optional(),
      /** 批量永久删除的唯一附件 ID。 */
      mediaIds: z.array(z.number().int().positive()).min(1).max(100).optional(),
      /** 显式确认永久删除附件及其文件。 */
      force: z.literal(true),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(deleteMediaItems),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_media_upload",
    /** 客户端展示标题。 */
    title: "Upload WordPress media",
    /** 调用条件和操作说明。 */
    description:
      "Upload one local file or 1-100 items. JPEG/PNG up to 32 MiB may be optimized to WebP; other files and failed optimizations retain the original. WordPress controls allowed types and sizes. Chinese filenames are supported.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 由领域服务按详情级别生成结果。 */
    acceptsDetail: true,
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 单文件上传时使用的本地媒体路径。 */
      filePath: z
        .string()
        .min(1)
        .optional()
        .describe("Single local media file path (Chinese filenames supported); mutually exclusive with items."),
      /** 创建附件时关联的文章 ID，0 表示不关联。 */
      post: z
        .number()
        .int()
        .nonnegative()
        .max(Number.MAX_SAFE_INTEGER)
        .optional()
        .describe("Parent post ID set in the initial upload; 0 leaves it unattached."),
      /** 附件标题。 */
      title: z.string().optional().describe("Media title."),
      /** 附件替代文本。 */
      altText: z.string().optional().describe("Media alt text."),
      /** 附件说明文字。 */
      caption: z.string().optional().describe("Media caption."),
      /** 附件描述。 */
      description: z.string().optional().describe("Media description."),
      /** 批量上传条目，和单文件字段互斥。 */
      items: z.array(mediaUploadItemSchema).min(1).max(100).optional(),
    }),
    /** 调用对应的领域服务。 */
    handler: (client, input) => (input.items === undefined ? singleUpload(client, input) : batchUpload(client, input)),
  },
] as const satisfies readonly ToolDefinition[];
