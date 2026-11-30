import { uploadMediaFile } from "./upload.js";
import { toListResult, type ListResult } from "../support/response.js";
import type { WordPressClient } from "../../core/index.js";
import { assertPositiveId, assertPerPage, assertUniquePositiveIds } from "../../mcp/support/validation.js";
import { projectResource, resolveProjection } from "../../mcp/support/projection.js";

/** 媒体批量导入输入，每个条目使用与单文件上传相同的字段。 */
export interface MediaBatchImportInput {
  /** 按输入顺序导入的 1 至 100 个本地媒体文件及其元数据。 */
  items: MediaUploadInput[];
}
/** 单个媒体导入结果，失败不代表远端一定没有创建附件。 */
export interface MediaImportItemResult {
  /** 对应输入数组的零基索引。 */
  index: number;
  /** 对应的本地文件路径。 */
  filePath: string;
  /** 是否确认上传及所请求元数据设置成功。 */
  success: boolean;
  /** 确认成功时返回的附件 ID。 */
  id?: number;
  /** 成功附件的文件地址。 */
  source_url?: string;
  /** 失败原因的有界摘要。 */
  error?: string;
}

/** 批量导入汇总与逐项回执，不重复返回完整附件实体。 */
export interface MediaBatchImportResult {
  /** 输入文件总数。 */
  total: number;
  /** 确认成功的数量。 */
  succeeded: number;
  /** 未确认成功的数量。 */
  failed: number;
  /** 与输入顺序一致的逐项结果。 */
  items: MediaImportItemResult[];
  /** 发生失败时的恢复提示，避免未知写入状态造成重复附件。 */
  next?: string;
}

/** 在任何上传前校验全部条目的字段，避免后续输入错误导致部分导入。 */
export function validateMediaBatchImport(input: MediaBatchImportInput): void {
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) {
    throw new TypeError("Media import items must contain 1 to 100 entries.");
  }
  for (const item of input.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)
      || typeof item.filePath !== "string" || !item.filePath.trim()) {
      throw new TypeError("Each media import item requires a non-blank filePath.");
    }
    for (const [key, value] of Object.entries(item)) {
      if (!["filePath", "title", "altText", "caption", "description", "categories", "post"].includes(key)) {
        throw new TypeError(`Unsupported media import field: ${key}.`);
      }
      if (key !== "categories" && key !== "post" && value !== undefined && typeof value !== "string") {
        throw new TypeError(`Media import ${key} must be a string.`);
      }
    }
    assertUniquePositiveIds(item.categories, "Media categories");
    if (item.post !== undefined) assertMediaParent(item.post);
  }
}

/** 顺序导入媒体，复用单文件上传与失败清理；单项失败后继续，不自动重试写入。 */
export async function batchImportMedia(client: WordPressClient, input: MediaBatchImportInput): Promise<MediaBatchImportResult> {
  validateMediaBatchImport(input);
  const items: MediaImportItemResult[] = [];
  for (const [index, item] of input.items.entries()) {
    try {
      const media = await uploadMedia(client, item);
      assertPositiveId(media.id, "Uploaded media id");
      items.push({ index, filePath: item.filePath, success: true, id: media.id, source_url: media.source_url });
    } catch (error) {
      items.push({ index, filePath: item.filePath, success: false,
        error: (error instanceof Error ? error.message : "Media import failed.").slice(0, 1000) });
    }
  }
  const succeeded = items.filter((item) => item.success).length;
  const failed = items.length - succeeded;
  return { total: items.length, succeeded, failed, items,
    ...(failed ? { next: "Check failed items against the media library before retrying: timeouts or cleanup failures may leave attachments. Do not re-import successful items." } : {}) };
}

/** 媒体列表的分页与筛选条件。 */
export interface MediaListInput {
  /** 页码，从 1 开始。 */
  page?: number;
  /** 每页数量，范围 1 至 100，默认 20。 */
  perPage?: number;
  /** 标题或正文搜索文本。 */
  search?: string;
  /** 限定返回的附件 ID 列表。 */
  include?: number[];
  /** 排除的附件 ID 列表。 */
  exclude?: number[];
  /** 所属文章 ID；0 表示未附加到文章。 */
  parent?: number;
  /** 媒体大类，例如 image、video、audio 或 application。 */
  mediaType?: "image" | "video" | "audio" | "application" | "text";
  /** 精确 MIME 类型，例如 image/webp。 */
  mimeType?: string;
  /** 按 Jelly Editor 媒体分类 ID 筛选，匹配任一分类。 */
  categories?: number[];
}

/** 单个媒体附件的读取输入。 */
export interface MediaGetInput {
  /** 需要读取的正安全整数附件 ID。 */
  mediaId: number;
  /** view 返回展示内容；edit 返回可编辑原始字段并要求编辑权限。 */
  context?: "view" | "edit";
}

/** 媒体附件允许更新的元数据；不替换原始文件。 */
export interface MediaDataInput {
  /** 媒体标题，空字符串清空。 */
  title?: string;
  /** 替代文本，空字符串清空。 */
  altText?: string;
  /** 媒体说明文字，空字符串清空。 */
  caption?: string;
  /** 媒体描述，空字符串清空。 */
  description?: string;
  /** 媒体别名，由 WordPress 规范化。 */
  slug?: string;
  /** 所属文章 ID，0 解除附件与文章的关联。 */
  post?: number;
  /** 替换附件的全部媒体分类；空数组清空，省略保持不变。 */
  categories?: number[];
}

/** 更新现有媒体元数据的输入。 */
export interface MediaUpdateInput {
  /** 要修改的附件 ID。 */
  mediaId: number;
  /** 仅包含本次需要修改的字段。 */
  data: MediaDataInput;
}

/** 永久删除媒体附件的输入。 */
export interface MediaDeleteInput {
  /** 要删除的附件 ID。 */
  mediaId: number;
  /** 必须显式传 true；附件及其文件将永久删除。 */
  force: true;
}

/** 统一媒体查询工具的输入；operation 决定分页查询或读取单个附件。 */
export type MediaQueryInput = MediaListInput & {
  /** list 返回分页媒体列表，get 按附件 ID 返回单条记录。 */
  operation: "list" | "get";
  /** get 操作必填的附件 ID。 */
  mediaId?: number;
  /** get 操作的读取上下文。 */
  context?: "view" | "edit";
};

/** 媒体批量更新中的单个条目。 */
export interface MediaBatchUpdateItem extends MediaUpdateInput {}

/** 统一媒体更新工具的输入，支持单条参数或批量 items，二者互斥。 */
export interface MediaUpdateToolInput {
  /** 单条更新的附件 ID。 */
  mediaId?: number;
  /** 单条更新的媒体字段。 */
  data?: MediaDataInput;
  /** 批量更新条目，最多 100 条。 */
  items?: MediaBatchUpdateItem[];
}

/** 统一媒体删除工具的输入，支持单个 mediaId 或多个 mediaIds。 */
export interface MediaDeleteToolInput {
  /** 单条删除的附件 ID。 */
  mediaId?: number;
  /** 批量删除的附件 ID，最多 100 个。 */
  mediaIds?: number[];
  /** 必须显式确认永久删除附件及其文件。 */
  force: true;
}

/** 批量媒体写入的逐项回执。 */
export interface MediaMutationItemResult {
  /** 输入中的零基索引。 */
  index: number;
  /** 当前附件 ID。 */
  id: number;
  /** 当前操作是否成功。 */
  success: boolean;
  /** 成功时返回的远端结果。 */
  result?: unknown;
  /** 失败时返回的有界错误信息。 */
  error?: string;
}

/** 批量媒体写入汇总。 */
export interface MediaMutationBatchResult {
  /** 输入总数。 */
  total: number;
  /** 成功数量。 */
  succeeded: number;
  /** 失败数量。 */
  failed: number;
  /** 与输入顺序一致的逐项回执。 */
  items: MediaMutationItemResult[];
}

/** 校验文章关联 ID，允许用 0 表示没有关联文章。 */
function assertMediaParent(value: unknown): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError("Media parent/post must be a non-negative safe integer.");
  }
}

/** 分页读取媒体库，保留 WordPress 返回的实体及分页信息。 */
export async function listMedia(client: WordPressClient, input: MediaListInput): Promise<ListResult<MediaUploadPayload>> {
  if (input.page !== undefined) assertPositiveId(input.page, "Media page");
  assertPerPage(input.perPage);
  assertUniquePositiveIds(input.include, "Media include");
  assertUniquePositiveIds(input.exclude, "Media exclude");
  assertUniquePositiveIds(input.categories, "Media categories");
  if (input.parent !== undefined) assertMediaParent(input.parent);
  if (input.mediaType !== undefined && !["image", "video", "audio", "application", "text"].includes(input.mediaType)) {
    throw new TypeError("Unsupported mediaType.");
  }
  for (const value of [input.search, input.mimeType]) {
    if (value !== undefined && typeof value !== "string") throw new TypeError("Media search and mimeType must be strings.");
  }
  return client.request<MediaUploadPayload[]>({
    method: "GET",
    path: "wp/v2/media",
    query: {
      page: input.page ?? 1,
      per_page: input.perPage ?? 20,
      search: input.search,
      include: input.include?.join(","),
      exclude: input.exclude?.join(","),
      parent: input.parent,
      media_type: input.mediaType,
      mime_type: input.mimeType,
      ...(input.categories !== undefined ? { media_category: input.categories.join(",") } : {})
    }
  }).then(toListResult);
}

/** 按附件 ID 读取媒体；仅显式 edit 时请求可编辑原始字段。 */
export async function getMedia(client: WordPressClient, input: MediaGetInput): Promise<MediaUploadPayload> {
  assertPositiveId(input.mediaId, "Media id");
  if (input.context !== undefined && input.context !== "view" && input.context !== "edit") {
    throw new TypeError("Media context must be view or edit.");
  }
  return client.request<MediaUploadPayload>({
    method: "GET",
    path: `wp/v2/media/${input.mediaId}`,
    query: { context: input.context ?? "view" }
  }).then((response) => response.data);
}

/** 更新附件元数据，保留显式清空值，拒绝空更新及无法识别的字段。 */
export async function updateMedia(client: WordPressClient, input: MediaUpdateInput): Promise<MediaUploadPayload> {
  assertPositiveId(input.mediaId, "Media id");
  if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) {
    throw new TypeError("Media data must be an object.");
  }
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input.data)) {
    if (!["title", "altText", "caption", "description", "slug", "post", "categories"].includes(key)) {
      throw new TypeError(`Unsupported media data field: ${key}.`);
    }
    if (value === undefined) continue;
    if (key === "categories") assertUniquePositiveIds(value as number[], "Media categories");
    else if (key === "post") assertMediaParent(value);
    else if (typeof value !== "string") throw new TypeError(`Media ${key} must be a string.`);
    body[key === "altText" ? "alt_text" : key === "categories" ? "media_category" : key] = value;
  }
  if (Object.keys(body).length === 0) throw new TypeError("Media update requires at least one data field.");
  return client.request<MediaUploadPayload>({
    method: "POST",
    path: `wp/v2/media/${input.mediaId}`,
    body
  }).then((response) => response.data);
}

/** 永久删除附件及关联文件，不把未显式确认的请求升级为强制删除。 */
export async function deleteMedia(client: WordPressClient, input: MediaDeleteInput): Promise<unknown> {
  assertPositiveId(input.mediaId, "Media id");
  if (input.force !== true) throw new TypeError("Media deletion requires force: true and permanently deletes the attachment and files.");
  return client.request<unknown>({
    method: "DELETE",
    path: `wp/v2/media/${input.mediaId}`,
    query: { force: true }
  }).then((response) => response.data);
}

/** 根据 operation 统一执行媒体列表查询或单条读取。 */
export async function queryMedia(client: WordPressClient, input: MediaQueryInput): Promise<unknown> {
  if (input.operation === "list") {
    if (input.mediaId !== undefined || input.context !== undefined) throw new TypeError("Media list does not accept mediaId or context.");
    return listMedia(client, input);
  }
  if (input.operation === "get") {
    if (input.mediaId === undefined) throw new TypeError("mediaId is required for media get.");
    if ([input.page, input.perPage, input.search, input.include, input.exclude, input.parent, input.mediaType, input.mimeType, input.categories].some((value) => value !== undefined)) {
      throw new TypeError("Media get accepts only mediaId and context query fields.");
    }
    return getMedia(client, { mediaId: input.mediaId, context: input.context });
  }
  throw new TypeError("Media query operation must be list or get.");
}

/** 执行单条或批量媒体元数据更新；批量模式逐项返回成功或失败回执。 */
export async function updateMediaItems(client: WordPressClient, input: MediaUpdateToolInput): Promise<unknown> {
  const hasSingle = input.mediaId !== undefined || input.data !== undefined;
  const hasBatch = input.items !== undefined;
  if (hasSingle === hasBatch) throw new TypeError("Provide either mediaId with data or items.");
  if (hasSingle) {
    if (input.mediaId === undefined || input.data === undefined) throw new TypeError("Single media update requires mediaId and data.");
    return updateMedia(client, { mediaId: input.mediaId, data: input.data });
  }
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) {
    throw new TypeError("Media update items must contain 1 to 100 entries.");
  }
  const items: MediaMutationItemResult[] = [];
  for (const [index, item] of input.items.entries()) {
    try {
      items.push({ index, id: item.mediaId, success: true, result: await updateMedia(client, item) });
    } catch (error) {
      items.push({ index, id: item.mediaId, success: false, error: (error instanceof Error ? error.message : "Media update failed.").slice(0, 1000) });
    }
  }
  const succeeded = items.filter((item) => item.success).length;
  return { total: items.length, succeeded, failed: items.length - succeeded, items } satisfies MediaMutationBatchResult;
}

/** 执行单个或批量媒体永久删除；批量模式逐项返回成功或失败回执。 */
export async function deleteMediaItems(client: WordPressClient, input: MediaDeleteToolInput): Promise<unknown> {
  if (input.force !== true) throw new TypeError("Media deletion requires force: true.");
  const hasSingle = input.mediaId !== undefined;
  const hasBatch = input.mediaIds !== undefined;
  if (hasSingle === hasBatch) throw new TypeError("Provide either mediaId or mediaIds.");
  if (hasSingle) return deleteMedia(client, { mediaId: input.mediaId as number, force: true });
  assertUniquePositiveIds(input.mediaIds, "Media ids");
  if (!input.mediaIds || input.mediaIds.length < 1 || input.mediaIds.length > 100) {
    throw new TypeError("mediaIds must contain 1 to 100 unique IDs.");
  }
  const items: MediaMutationItemResult[] = [];
  for (const [index, id] of input.mediaIds.entries()) {
    try {
      items.push({ index, id, success: true, result: await deleteMedia(client, { mediaId: id, force: true }) });
    } catch (error) {
      items.push({ index, id, success: false, error: (error instanceof Error ? error.message : "Media deletion failed.").slice(0, 1000) });
    }
  }
  const succeeded = items.filter((item) => item.success).length;
  return { total: items.length, succeeded, failed: items.length - succeeded, items } satisfies MediaMutationBatchResult;
}

/** 媒体上传工具接收的 MCP 风格输入。 */
export interface MediaUploadInput {
  /** 默认 full 保留兼容实体；summary 仅返回上游实际提供的附件回执字段。 */
  detail?: "summary" | "full";
  /** 创建附件时关联的文章 ID；0 表示不关联，省略保持默认行为。 */
  post?: number;
  /** 上传完成时设置的 Jelly Editor 媒体分类 ID 列表。 */
  categories?: number[];
  /** MCP 服务进程可读取的本地媒体文件路径。 */
  filePath: string;
  /** WordPress 媒体标题。 */
  title?: string;
  /** WordPress 媒体替代文本。 */
  altText?: string;
  /** WordPress 媒体说明文字。 */
  caption?: string;
  /** WordPress 媒体描述。 */
  description?: string;
}

/** WordPress 媒体附件返回的最小稳定结构。 */
export interface MediaUploadPayload {
  /** WordPress 媒体附件 ID。 */
  id?: number;
  /** WordPress 媒体附件源文件 URL。 */
  source_url?: string;
  /** WordPress 媒体附件标题。 */
  title?: {
    /** 已渲染的标题文本。 */
    rendered?: string;
  };
  /** WordPress 媒体附件 slug。 */
  slug?: string;
  /** 允许保留 WordPress 返回的其他媒体字段。 */
  [key: string]: unknown;
}

/** 媒体替代文本更新工具接收的 MCP 风格输入。 */
export interface MediaAltUpdateInput {
  /** 默认 full 保持兼容；summary 返回附件 ID、URL、alt 及分类等必要字段。 */
  detail?: "summary" | "full";
  /** 要更新的正安全整数媒体附件 ID。 */
  mediaId: number;
  /** 要写入的媒体替代文本，允许空字符串用于清除现有内容。 */
  altText: string;
}

/** 媒体替代文本更新后返回的 WordPress 附件实体。 */
export interface MediaAltUpdatePayload extends MediaUploadPayload {
  /** 已更新的 WordPress 媒体附件 ID。 */
  id: number;
  /** WordPress 返回的最新媒体替代文本。 */
  alt_text?: string;
}

/** 从本地文件上传媒体，并把 MCP camelCase 元数据映射为 WordPress client 选项。 */
export async function uploadMedia(
  client: WordPressClient,
  input: MediaUploadInput
): Promise<MediaUploadPayload> {
  const fields = resolveProjection({ detail: input.detail }, ["id", "source_url", "alt_text", "media_type", "mime_type", "media_category", "post"], "full");
  if (!input.filePath) {
    throw new Error("Media filePath is required.");
  }
  assertUniquePositiveIds(input.categories, "Media categories");
  if (input.post !== undefined) assertMediaParent(input.post);
  return projectResource(await uploadMediaFile(client, input), fields);
}

/** 按附件 ID 更新 WordPress 媒体替代文本，空字符串会清除现有内容。 */
export async function updateMediaAlt(
  client: WordPressClient,
  input: MediaAltUpdateInput
): Promise<MediaAltUpdatePayload> {
  const fields = resolveProjection({ detail: input.detail }, ["id", "source_url", "alt_text"], "full");
  assertPositiveId(input.mediaId, "Media id");
  if (typeof input.altText !== "string") {
    throw new Error("Media altText must be a string.");
  }
  return projectResource<MediaAltUpdatePayload>(await client.request<MediaAltUpdatePayload>({
    method: "POST",
    path: `wp/v2/media/${input.mediaId}`,
    body: {
      alt_text: input.altText
    },
    query: fields ? { _fields: fields.join(",") } : undefined
  }).then((response) => response.data), fields);
}
