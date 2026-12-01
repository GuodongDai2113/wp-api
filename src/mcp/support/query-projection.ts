import type { WpApiToolInput, WpApiToolName } from "../router.js";

/** 文章、页面和商品列表概览所需的定位、状态及分类字段。 */
const POST_LIST_FIELDS = ["id", "type", "title", "slug", "status", "link", "modified", "featured_media", "categories", "product_cat"];
/** 分类列表概览所需的名称、层级和使用数量字段。 */
const TAXONOMY_LIST_FIELDS = ["id", "taxonomy", "name", "slug", "parent", "count", "link"];
/** 媒体列表概览保留定位和原图尺寸，避免携带所有派生图片数据。 */
const MEDIA_LIST_FIELDS = ["id", "title", "slug", "status", "source_url", "alt_text", "media_type", "mime_type",
  "media_details.width", "media_details.height", "media_details.file", "media_details.filesize", "media_category", "post", "modified"];

/**
 * 仅为未显式选字段的概览列表提供预设；详情、计数和仅导出保持原有读取语义。
 * 返回独立数组，避免调用方修改共享预设；full 和显式 fields 始终优先。
 */
export function getQueryOverviewFields(toolName: WpApiToolName, input: WpApiToolInput): string[] | undefined {
  if (input.operation !== "list" || input.detail === "full" || input.fields !== undefined || input.exportOnly === true) return undefined;
  if (toolName === "wp_media_query") return [...MEDIA_LIST_FIELDS];
  if (toolName === "wp_resource_query") {
    const target = input.target as { type?: string } | undefined;
    return [...(target?.type === "taxonomy" ? TAXONOMY_LIST_FIELDS : POST_LIST_FIELDS)];
  }
  return undefined;
}
