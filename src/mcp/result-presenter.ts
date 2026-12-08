import { getQueryOverviewFields } from "./support/query-projection.js";
import { projectResource, resolveProjection } from "./support/projection.js";
import { mutationReceipt } from "./support/mutation-receipt.js";
import type { WpApiToolContext, WpApiToolName, WpApiToolInput } from "./router.js";
/** 工具输出模式：概览精简业务正文字段，完整模式保留全部结果。 */
export type ToolOutputDetail = "overview" | "full";

/** 各领域实体的概览省略字段；未登记工具保留领域层已生成的结果。 */
const OVERVIEW_OMISSIONS: Partial<Record<WpApiToolName, readonly string[]>> = {
  /** 资源查询概览省略正文、摘要和完整元数据。 */
  wp_resource_query: ["content", "excerpt", "meta"],
  /** 资源创建结果省略正文，保留定位信息与执行回执。 */
  wp_resource_create: ["content", "excerpt", "meta"],
  /** 资源更新结果省略正文，保留执行状态和错误信息。 */
  wp_resource_update: ["content", "excerpt", "meta"],
  /** 资源删除结果精简被删除实体的正文。 */
  wp_resource_delete: ["content", "excerpt", "meta"],
  /** 媒体查询省略长描述、说明和元数据，保留地址与尺寸。 */
  wp_media_query: ["description", "caption", "meta"],
  /** 媒体上传结果省略长文本，保留附件定位信息。 */
  wp_media_upload: ["description", "caption", "meta"],
  /** 媒体更新结果省略长文本，保留逐项执行回执。 */
  wp_media_update: ["description", "caption", "meta"],
  /** 媒体删除结果精简被删除附件的长文本。 */
  wp_media_delete: ["description", "caption", "meta"]
};

/** 判断结果是否为对象，避免将数组当作实体字段处理。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 仅投影当前实体，不把 items、result 或 previous 等自定义字段识别为包装。 */
function projectEntity(value: unknown, omissions: readonly string[], fields?: string[]): unknown {
  if (!isRecord(value)) return value;
  if (fields) return projectResource(value, fields);
  const omittedFields = omissions.filter((key) => Object.hasOwn(value, key));
  if (!omittedFields.length) return value;
  return {
    ...Object.fromEntries(Object.entries(value).filter(([key]) => !omissions.includes(key))),
    omittedFields: [...new Set([...(Array.isArray(value.omittedFields) ? value.omittedFields : []), ...omittedFields])]
  };
}

/** 处理删除回执中的 previous 实体，保留顶层删除状态和其他回执字段。 */
function projectDeletion(value: unknown, omissions: readonly string[]): unknown {
  if (isRecord(value) && typeof value.deleted === "boolean" && isRecord(value.previous)) {
    return { ...value, previous: projectEntity(value.previous, omissions) };
  }
  return projectEntity(value, omissions);
}

/** 根据工具及操作定位列表或批量回执中的实体，不递归猜测业务对象结构。 */
function projectToolResult(toolName: WpApiToolName, value: unknown, input: WpApiToolInput,
  omissions: readonly string[], fields?: string[]): unknown {
  if (!isRecord(value)) return value;
  if (["wp_resource_query", "wp_media_query"].includes(toolName)) {
    if (input.operation === "count" || input.exportOnly === true) return value;
    if (input.operation !== "get" && Array.isArray(value.items)) {
      return { ...value, items: value.items.map((item) => projectEntity(item, omissions, fields)) };
    }
    return projectEntity(value, omissions, fields);
  }
  if (Array.isArray(value.items) && typeof value.total === "number") {
    return { ...value, items: value.items.map((item) => {
      if (["wp_media_update", "wp_media_delete"].includes(toolName) && isRecord(item) && Object.hasOwn(item, "result")) {
        return { ...item, result: toolName === "wp_media_delete"
          ? projectDeletion(item.result, omissions) : projectEntity(item.result, omissions) };
      }
      return projectEntity(item, omissions);
    }) };
  }
  if (["wp_resource_delete", "wp_media_delete"].includes(toolName)) return projectDeletion(value, omissions);
  return projectEntity(value, omissions);
}

/** 为资源和媒体的单页查询补充分页事实；complete 表示本次结果包含全部匹配项。 */
function withQueryPagination(toolName: WpApiToolName, data: unknown, input: WpApiToolInput): unknown {
  if (!["wp_resource_query", "wp_media_query"].includes(toolName)
    || input.operation !== "list" || !isRecord(data) || !Array.isArray(data.items) || !isRecord(data.pagination)) return data;
  const { total, totalPages } = data.pagination;
  if (typeof total !== "number" || typeof totalPages !== "number") return data;
  const page = typeof input.page === "number" ? input.page : 1;
  const hasMore = page < totalPages;
  return { ...data, pagination: { ...data.pagination, page, returned: data.items.length,
    hasMore, nextPage: hasMore ? page + 1 : null, complete: page === 1 && data.items.length === total } };
}

/** 按领域和显式字段交付结果；字段优先于 detail，完整模式不自动落盘或截断。 */
async function formatToolResult(toolName: WpApiToolName, data: unknown, detail: ToolOutputDetail, input: WpApiToolInput) {
  if (input.find !== undefined && toolName.endsWith("_query")) {
    return { structuredContent: { result: data }, content: [{ type: "text" as const, text: "Result is available in structuredContent.result.\n" }] };
  }
  const supportsFields = ["wp_resource_query", "wp_media_query"].includes(toolName)
    && ["get", "list"].includes(String(input.operation)) && input.exportOnly !== true;
  const fields = supportsFields && input.fields !== undefined
    ? resolveProjection({ fields: input.fields as string[] }, [], "full") : getQueryOverviewFields(toolName, { ...input, detail });
  const omissions = detail === "full" ? [] : OVERVIEW_OMISSIONS[toolName] ?? [];
  const prepared = withQueryPagination(toolName, data, input);
  const result = fields || omissions.length ? projectToolResult(toolName, prepared, input, omissions, fields) : prepared;
  if (JSON.stringify(result) === undefined) throw new Error("Tool result cannot be serialized as JSON.");
  return {
    structuredContent: { result },
    content: [{ type: "text" as const, text: "Result is available in structuredContent.result.\n" }]
  };
}
/** 为交付失败保留全部条目的定位信息，不从输入回显凭据或业务正文。 */
function summarizeDelivery(toolName: WpApiToolName, value: unknown, requestedId?: number): Record<string, unknown> {
  const data = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const isResourceBatch = ["wp_resource_create", "wp_resource_update", "wp_resource_delete"].includes(toolName)
    && Array.isArray(data.items) && typeof data.total === "number";
  if (["wp_resource_create", "wp_resource_update", "wp_resource_delete"].includes(toolName) && !isResourceBatch) {
    return { ...mutationReceipt(toolName.replace(/^wp_(resource|product)_/, "") as "create" | "update" | "delete", data, requestedId) };
  }
  const summary: Record<string, unknown> = {};
  for (const key of ["id", "total", "succeeded", "failed", "unknown", "notExecuted", "page", "perPage", "nextPage"]) {
    if (data[key] === null || typeof data[key] === "number") summary[key] = data[key];
  }
  if (typeof data.unknown === "number" && data.unknown > 0) summary.recovery = "Unknown entries may have been applied; repeating them can duplicate effects. not_executed entries were not sent.";
  if (typeof data.pagination === "object" && data.pagination !== null) {
    const pagination = data.pagination as Record<string, unknown>;
    summary.pagination = Object.fromEntries(["total", "totalPages", "page", "perPage", "returned", "nextPage", "hasMore", "complete"].filter((key) => typeof pagination[key] === "number" || typeof pagination[key] === "boolean" || pagination[key] === null).map((key) => [key, pagination[key]]));
  }
  if (Array.isArray(data.items)) {
    summary.returnedItems = data.items.length;

    summary.items = data.items.map((item: Record<string, unknown>) => {
      if (!item || typeof item !== "object") return {};
      return Object.fromEntries(["index", "sourceId", "id", "success", "state"].filter((key) => typeof item[key] === "number" || typeof item[key] === "boolean" || item[key] === null || (key === "state" && ["unknown", "not_executed"].includes(String(item[key])))).map((key) => [key, item[key]]));
    });
  }
  return summary;
}

/** 批量部分失败和未知回执继续使用 MCP isError，不将业务错误包装为普通成功。 */
function hasExecutionError(toolName: WpApiToolName, value: unknown, requestedId?: number): boolean {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  if (["wp_elementor_push", "wp_elementor_create", "wp_elementor_settings"].includes(toolName)) return ["verification", "cache", "write_unknown"].includes(String(data.stage));
  const isResourceMutation = ["wp_resource_create", "wp_resource_update", "wp_resource_delete"].includes(toolName);
  if (isResourceMutation && Array.isArray(data.items) && typeof data.total === "number") {
    return ["failed", "unknown", "notExecuted"].some((key) => typeof data[key] === "number" && (data[key] as number) > 0);
  }
  if (isResourceMutation) {
    return mutationReceipt(toolName.replace(/^wp_(resource|product)_/, "") as "create" | "update" | "delete", value, requestedId).execution === "unknown";
  }
  return ["wp_seo_update", "wp_menu_create", "wp_menu_update", "wp_menu_delete", "wp_media_upload", "wp_media_update", "wp_media_delete"].includes(toolName) && Array.isArray(data.items)
    && ["failed", "unknown", "notExecuted"].some((key) => typeof data[key] === "number" && (data[key] as number) > 0);
}

/**
 * 领域操作完成后独立交付结果。序列化失败不抹掉已知回执，也不把失败误报为远端未执行。
 * isError 表示需要处理交付问题；明确要求先核查远端，禁止盲目重跑写入。
 */
export async function toToolResult(toolName: WpApiToolName, data: unknown, context: WpApiToolContext, requestedId?: number, detail: ToolOutputDetail = "overview", input: WpApiToolInput = {}) {
  try {
    const result = await formatToolResult(toolName, data, detail, input);
    return hasExecutionError(toolName, data, requestedId) ? { ...result, isError: true } : result;
  } catch {
    const receipt = { domainCompleted: true, deliveryError: { code: "result_delivery_failed",
      message: "Operation returned, but result delivery failed. Remote writes may already be applied; the receipt contains known outcomes." },
      summary: summarizeDelivery(toolName, data, requestedId) };
    return { isError: true, structuredContent: { result: receipt }, content: [{ type: "text" as const, text: JSON.stringify(receipt) }] };
  }
}
