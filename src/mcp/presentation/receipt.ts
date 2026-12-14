import { mutationReceipt } from "../../features/support/mutation-receipt.js";
import { tools, type WpApiToolName } from "../registry/index.js";

/** 为交付失败保留全部条目的定位信息，不从输入回显凭据或业务正文。 */
export function summarizeDelivery(
  toolName: WpApiToolName,
  value: unknown,
  requestedId?: number,
): Record<string, unknown> {
  const data = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const isResourceBatch =
    ["wp_resource_create", "wp_resource_update", "wp_resource_delete"].includes(toolName) &&
    Array.isArray(data.items) &&
    typeof data.total === "number";
  if (["wp_resource_create", "wp_resource_update", "wp_resource_delete"].includes(toolName) && !isResourceBatch) {
    return {
      ...mutationReceipt(toolName.replace(/^wp_resource_/, "") as "create" | "update" | "delete", data, requestedId),
    };
  }
  const summary: Record<string, unknown> = {};
  for (const key of ["id", "total", "succeeded", "failed", "unknown", "notExecuted", "page", "perPage", "nextPage"]) {
    if (data[key] === null || typeof data[key] === "number") summary[key] = data[key];
  }
  if (typeof data.unknown === "number" && data.unknown > 0)
    summary.recovery =
      "Unknown entries may have been applied; repeating them can duplicate effects. not_executed entries were not sent.";
  if (typeof data.pagination === "object" && data.pagination !== null) {
    const pagination = data.pagination as Record<string, unknown>;
    summary.pagination = Object.fromEntries(
      ["total", "totalPages", "page", "perPage", "returned", "nextPage", "hasMore", "complete"]
        .filter(
          (key) =>
            typeof pagination[key] === "number" || typeof pagination[key] === "boolean" || pagination[key] === null,
        )
        .map((key) => [key, pagination[key]]),
    );
  }
  if (Array.isArray(data.items)) {
    summary.returnedItems = data.items.length;

    summary.items = data.items.map((item: Record<string, unknown>) => {
      if (!item || typeof item !== "object") return {};
      return Object.fromEntries(
        ["index", "sourceId", "id", "success", "state"]
          .filter(
            (key) =>
              typeof item[key] === "number" ||
              typeof item[key] === "boolean" ||
              item[key] === null ||
              (key === "state" && ["unknown", "not_executed"].includes(String(item[key]))),
          )
          .map((key) => [key, item[key]]),
      );
    });
  }
  return summary;
}

/** 批量部分失败和未知回执继续使用 MCP isError，不将业务错误包装为普通成功。 */
export function hasExecutionError(toolName: WpApiToolName, value: unknown, requestedId?: number): boolean {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  const check = tools.get(toolName)?.executionError;
  if (check) return check(data);
  const isResourceMutation = ["wp_resource_create", "wp_resource_update", "wp_resource_delete"].includes(toolName);
  if (isResourceMutation && Array.isArray(data.items) && typeof data.total === "number") {
    return ["failed", "unknown", "notExecuted"].some(
      (key) => typeof data[key] === "number" && (data[key] as number) > 0,
    );
  }
  if (isResourceMutation) {
    return (
      mutationReceipt(toolName.replace(/^wp_resource_/, "") as "create" | "update" | "delete", value, requestedId)
        .execution === "unknown"
    );
  }
  return (
    [
      "wp_menu_create",
      "wp_menu_update",
      "wp_menu_delete",
      "wp_media_upload",
      "wp_media_update",
      "wp_media_delete",
    ].includes(toolName) &&
    Array.isArray(data.items) &&
    ["failed", "unknown", "notExecuted"].some((key) => typeof data[key] === "number" && (data[key] as number) > 0)
  );
}
