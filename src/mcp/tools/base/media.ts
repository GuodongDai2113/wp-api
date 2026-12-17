import {
  uploadMedia,
  batchImportMedia,
  queryMedia,
  updateMediaItems,
  deleteMediaItems,
} from "../../../services/base/media/service.js";
import { z } from "zod";
import {
  listOrGet,
  entityReadShape,
  entityFilters,
  writeInputShape,
  inlineItems,
  deleteInputShape,
  collectionQuery,
  nonBlankStringSchema,
} from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 上传和更新共用的媒体文本字段，空串表示显式清空。 */
const mediaTextShape = {
  /** 媒体标题。 */
  title: z.string().optional(),
  /** 附件替代文本。 */
  altText: z.string().optional(),
  /** 附件说明文字。 */
  caption: z.string().optional(),
  /** 附件描述。 */
  description: z.string().optional(),
};

/** 媒体更新至少提交一个字段，编号零可解除父文章关联。 */
const mediaDataSchema = z
  .object({
    ...mediaTextShape,
    /** 附件别名。 */
    slug: z.string().optional(),
    /** 关联文章，零表示解除关联。 */
    post: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((value) => value !== undefined), "At least one media field is required.");

/** 单条与批量上传共用父文章限制和文本字段。 */
const uploadShape = {
  /** 父文章编号，零表示不关联。 */
  post: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  ...mediaTextShape,
};

/** 每个批量条目必须指定独立路径。 */
const mediaUploadItemSchema = z
  .object({
    /** 服务端允许目录内的本地文件路径。 */
    filePath: nonBlankStringSchema,
    ...uploadShape,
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
    description: "List media with URLs and dimensions or get by id. Use full for generated sizes.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 查询支持文本查找和详情级别，由协议层处理详情。 */
    query: "standard",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...entityReadShape,
      /** 选择分页列表或按 ID 读取。 */
      operation: listOrGet,
      /** 列表筛选条件与分页。 */
      query: collectionQuery({
        ...entityFilters,
        /** 限定所属文章，0 表示未关联文章。 */
        parent: z.number().int().nonnegative().optional().describe("Parent post ID; 0 selects unattached media."),
        /** WordPress 媒体大类。 */
        media_type: z.enum(["image", "video", "audio", "application", "text"]).optional(),
        /** 精确的媒体 MIME 类型。 */
        mime_type: z.string().optional().describe("E.g. image/webp."),
      }),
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
    description: "Update attachment metadata with id + data or items.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...writeInputShape(mediaDataSchema),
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
    description: "Permanently delete attachments and files. Requires id or ids and force=true.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...deleteInputShape,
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
    description: "Upload a local file or items. JPEG/PNG up to 32 MiB may convert to WebP.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      /** 单文件上传时使用的本地媒体路径。 */
      filePath: z.string().min(1).optional().describe("Local path instead of items."),
      ...uploadShape,
      /** 批量上传条目，和单文件字段互斥。 */
      items: inlineItems(mediaUploadItemSchema),
    }),
    /** 调用对应的领域服务。 */
    handler: (client, input) => (input.items === undefined ? singleUpload(client, input) : batchUpload(client, input)),
  },
] as const satisfies readonly ToolDefinition[];
