import { getResourceTargetConfig, resolveResourceTarget } from "../../features/base/resources/definitions.js";
import type { WpApiToolName } from "../registry/index.js";
import type { WpApiToolInput } from "../types.js";

/** 文章类型资源列表概览所需的通用定位与状态字段；分类字段由资源注册决定。 */
const POST_LIST_FIELDS = ["id", "type", "title", "slug", "status", "link", "modified", "featured_media"];
/** 分类列表概览所需的名称、层级和使用数量字段。 */
const TAXONOMY_LIST_FIELDS = ["id", "taxonomy", "name", "slug", "parent", "count", "link"];
/** 媒体列表概览保留定位和原图尺寸，避免携带所有派生图片数据。 */
const MEDIA_LIST_FIELDS = [
  "id",
  "title",
  "slug",
  "status",
  "source_url",
  "alt_text",
  "media_type",
  "mime_type",
  "media_details.width",
  "media_details.height",
  "media_details.file",
  "media_details.filesize",
  "post",
  "modified",
];

/**
 * 仅为未显式选字段的概览列表提供预设；详情、计数和仅导出保持原有读取语义。
 * 返回独立数组，避免调用方修改共享预设；full 和显式 fields 始终优先。
 */
export function getQueryOverviewFields(toolName: WpApiToolName, input: WpApiToolInput): string[] | undefined {
  if (input.operation !== "list" || input.detail === "full" || input.fields !== undefined || input.exportOnly === true)
    return undefined;
  if (toolName === "wp_media_query") return [...MEDIA_LIST_FIELDS];
  if (toolName === "wp_term_query") return [...TAXONOMY_LIST_FIELDS];
  if (toolName === "wp_post_query") {
    // 拓展文章类型使用注册的分类关联字段。
    const config =
      input.postType === undefined ? undefined : getResourceTargetConfig(resolveResourceTarget("post", input.postType));
    const fields = [...POST_LIST_FIELDS];
    if (config?.categoryField) fields.push(config.categoryField);
    if (config?.tagField) fields.push(config.tagField);
    if (config?.taxonomies) fields.push(...Object.values(config.taxonomies));
    if (config?.hierarchical) fields.push("parent");
    if (config?.supportsMenuOrder) fields.push("menu_order");
    return fields;
  }
  return undefined;
}
