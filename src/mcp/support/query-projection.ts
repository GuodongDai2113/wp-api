import { resourceOverview } from "../../services/base/resources/options.js";
import { getResourceTargetConfig, resolveResourceTarget } from "../../services/base/resources/definitions.js";
import type { WpApiToolName } from "../registry/index.js";
import type { WpApiToolInput } from "../types.js";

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
  if (toolName === "wp_term_query")
    return resourceOverview(getResourceTargetConfig(resolveResourceTarget("taxonomy", input.taxonomy ?? "category")));
  if (toolName === "wp_post_query") {
    // 拓展文章类型使用注册的分类关联字段。
    const config =
      input.postType === undefined ? undefined : getResourceTargetConfig(resolveResourceTarget("post", input.postType));
    return resourceOverview(config);
  }
  return undefined;
}
