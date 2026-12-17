import { globalInputShape } from "./common.js";
import type { WpApiToolName } from "../registry/index.js";
import type { WpApiToolInput } from "../types.js";
import { z } from "zod";
import type { ToolDefinition } from "../registry/definition.js";
import { queryFindSchema } from "../support/query-find.js";
import { resourceSchemas } from "./resources.js";

/** 所有查询共享相同的返回控制，筛选条件由各工具单独声明。 */
const outputShape = {
  /** 默认只返回概览，完整模式仍遵循显式字段与分页。 */
  full: z.boolean().optional(),
  /** 在当前响应文本中查找，不改变 WordPress 查询范围。 */
  find: queryFindSchema.optional(),
};

/** MCP 注册和直接调用共用严格参数声明，避免拼错筛选条件后扩大查询范围。 */
export function toolInputSchema(tool: ToolDefinition, resources = resourceSchemas()) {
  const connection = tool.connection === "authenticated" ? globalInputShape : {};
  return z.object({ ...connection, ...tool.inputSchema(resources), ...(tool.query ? outputShape : {}) }).strict();
}

/** 连接站点前检查跨字段约束，提示调用方可直接采用的参数组合。 */
export function validateOperation(name: WpApiToolName, input: WpApiToolInput) {
  const { operation, id, ids, data, items, jsonFile, fields, exportOnly, full } = input;
  const query = input.query as Record<string, unknown> | undefined;
  if (query !== undefined) {
    if (operation !== "list" && operation !== "count")
      throw new TypeError("Omit query for " + String(operation) + ". Use query for list or count only.");
    if (operation === "count" && query.page !== undefined)
      throw new TypeError("Omit query.page for count. Use query.per_page to calculate totalPages.");
    if (name === "wp_packages_query" && input.packageType === "theme" && query.search !== undefined)
      throw new TypeError("query.search is only available for plugins.");
  }
  if (
    (operation === "count" || exportOnly === true) &&
    (fields !== undefined || full === true || input.find !== undefined)
  )
    throw new TypeError("Omit fields, full and find for count or exportOnly.");
  if (["wp_post_query", "wp_term_query", "wp_media_query", "wp_menu_query"].includes(name)) {
    const single = operation === "get" || operation === "item";
    if (single !== (id !== undefined))
      throw new TypeError(single ? "Supply id for " + operation + "." : "Omit id for " + String(operation) + ".");
    if (operation !== "get" && input.context !== undefined) throw new TypeError("context requires operation=get.");
  }
  if (
    name === "wp_media_update" &&
    (items === undefined ? id === undefined || data === undefined : id !== undefined || data !== undefined)
  )
    throw new TypeError("Use id with data for one media update, or items for a batch.");
  if (name === "wp_menu_query" && operation !== "list" && input.includeLocations !== undefined)
    throw new TypeError("includeLocations requires operation=list.");
  if (
    ["wp_post_delete", "wp_term_delete", "wp_menu_delete", "wp_media_delete"].includes(name) &&
    (id === undefined) === (ids === undefined)
  )
    throw new TypeError("Delete requires exactly one of id or ids.");
  if (["wp_post_upsert", "wp_term_upsert", "wp_menu_upsert"].includes(name)) {
    if ([items, jsonFile, data].filter((value) => value !== undefined).length !== 1)
      throw new TypeError("Choose one write source: data, items or jsonFile.");
    if ((operation === "create" || data === undefined) && (id !== undefined || ids !== undefined))
      throw new TypeError("Omit top-level id and ids for create, items or jsonFile.");
    if (operation === "update" && data !== undefined && (id === undefined) === (ids === undefined))
      throw new TypeError("Update with data requires exactly one of id or ids.");
    if (operation === "update" && Array.isArray(items) && items.some((item) => item.id === undefined))
      throw new TypeError("Every update item requires id and data.");
  }
}
