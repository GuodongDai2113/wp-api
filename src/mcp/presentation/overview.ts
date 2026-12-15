import { getQueryOverviewFields } from "../support/query-projection.js";
import { projectResource, resolveProjection } from "../../features/support/projection.js";
import type { WpApiToolName } from "../registry/index.js";
import type { WpApiToolInput } from "../types.js";
/** 工具输出模式：概览精简业务正文字段，完整模式保留全部结果。 */
export type ToolOutputDetail = "overview" | "full";

/** 各领域实体的概览省略字段；未登记工具保留领域层已生成的结果。 */
const OVERVIEW_OMISSIONS: Partial<Record<WpApiToolName, readonly string[]>> = {
  /** 资源查询概览省略正文、摘要和完整元数据。 */
  wp_post_query: ["content", "excerpt", "meta"],
  /** 分类项查询概览省略完整元数据。 */
  wp_term_query: ["meta"],
  /** 媒体查询省略长描述、说明和元数据，保留地址与尺寸。 */
  wp_media_query: ["description", "caption", "meta"],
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
    omittedFields: [...new Set([...(Array.isArray(value.omittedFields) ? value.omittedFields : []), ...omittedFields])],
  };
}

/** 仅处理查询实体和分页列表，写入结果保留领域服务返回的全部字段。 */
function projectQueryResult(
  value: unknown,
  input: WpApiToolInput,
  omissions: readonly string[],
  fields?: string[],
): unknown {
  if (!isRecord(value) || input.operation === "count" || input.exportOnly === true) return value;
  if (input.operation !== "get" && Array.isArray(value.items)) {
    return { ...value, items: value.items.map((item) => projectEntity(item, omissions, fields)) };
  }
  return projectEntity(value, omissions, fields);
}

/** 为资源和媒体的单页查询补充分页事实；complete 表示本次结果包含全部匹配项。 */
function withQueryPagination(toolName: WpApiToolName, data: unknown, input: WpApiToolInput): unknown {
  if (
    !["wp_post_query", "wp_term_query", "wp_media_query"].includes(toolName) ||
    input.operation !== "list" ||
    !isRecord(data) ||
    !Array.isArray(data.items) ||
    !isRecord(data.pagination)
  )
    return data;
  const { total, totalPages } = data.pagination;
  if (typeof total !== "number" || typeof totalPages !== "number") return data;
  const page = typeof input.page === "number" ? input.page : 1;
  const hasMore = page < totalPages;
  return {
    ...data,
    pagination: {
      ...data.pagination,
      page,
      returned: data.items.length,
      hasMore,
      nextPage: hasMore ? page + 1 : null,
      complete: page === 1 && data.items.length === total,
    },
  };
}

/** 按领域和显式字段交付结果；字段优先于 detail，完整模式不自动落盘或截断。 */
export function formatToolResult(
  toolName: WpApiToolName,
  data: unknown,
  detail: ToolOutputDetail,
  input: WpApiToolInput,
) {
  if (input.find !== undefined) {
    return {
      structuredContent: { result: data },
      content: [{ type: "text" as const, text: "Result is available in structuredContent.result.\n" }],
    };
  }
  const supportsFields =
    ["wp_post_query", "wp_term_query", "wp_media_query"].includes(toolName) &&
    ["get", "list"].includes(String(input.operation)) &&
    input.exportOnly !== true;
  const fields =
    supportsFields && input.fields !== undefined
      ? resolveProjection({ fields: input.fields as string[] }, [], "full")
      : getQueryOverviewFields(toolName, { ...input, detail });
  const omissions = detail === "full" ? [] : (OVERVIEW_OMISSIONS[toolName] ?? []);
  const prepared = withQueryPagination(toolName, data, input);
  const result = fields || omissions.length ? projectQueryResult(prepared, input, omissions, fields) : prepared;
  if (JSON.stringify(result) === undefined) throw new Error("Tool result cannot be serialized as JSON.");
  return {
    structuredContent: { result },
    content: [{ type: "text" as const, text: "Result is available in structuredContent.result.\n" }],
  };
}
