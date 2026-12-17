import { withExtensionScope } from "../../services/base/schema/tool-scope.js";
import { toolInputSchema, validateOperation } from "../schemas/input.js";
import { isToolEnabled, validateExtensions } from "../extensions.js";
import { tools, type WpApiToolName } from "../registry/index.js";
import type { WpApiToolInput, WpApiToolContext } from "../types.js";
import { findQueryText, type QueryFindInput } from "../support/query-find.js";
import { getQueryOverviewFields } from "../support/query-projection.js";
import { authenticatedClient, routeClient } from "./client.js";
import { validateToolLocalPaths } from "./local-path.js";

/** 按定义选择连接并执行一次业务操作，文本查找只处理该次返回的数据。 */
async function executeScopedTool(
  toolName: WpApiToolName,
  raw: WpApiToolInput,
  context: WpApiToolContext,
  parsed: boolean,
) {
  const tool = tools.get(toolName);
  if (!tool) throw new Error(`Unknown MCP tool: ${String(toolName)}`);
  if (!isToolEnabled(toolName, context.extensions)) throw new Error(`Extension tool is disabled: ${toolName}`);
  const input: WpApiToolInput = parsed ? raw : toolInputSchema(tool).parse(raw);
  validateOperation(toolName, input);
  const { find, full, query, ...domainInput } = input;
  if (query !== undefined) {
    const filters = query as Record<string, unknown>;
    // 资源查询沿用 WordPress 字段名，其余集合调用 SDK 风格的服务参数。
    if (toolName === "wp_post_query" || toolName === "wp_term_query") Object.assign(domainInput, filters);
    else {
      const { per_page, media_type, mime_type, ...rest } = filters;
      Object.assign(domainInput, rest);
      if (per_page !== undefined) domainInput.perPage = per_page;
      if (media_type !== undefined) domainInput.mediaType = media_type;
      if (mime_type !== undefined) domainInput.mimeType = mime_type;
    }
  }
  const search = find as QueryFindInput | undefined;
  const mode = search || full === true ? "full" : "overview";
  const overviewFields = search ? undefined : getQueryOverviewFields(toolName, input);
  if (overviewFields) domainInput.fields = overviewFields;
  if (tool.query === "domain") domainInput.detail = mode;

  const validated = await validateToolLocalPaths(toolName, domainInput, context);
  let data: unknown;
  if (tool.connection === "local") {
    data = await tool.handler(validated, context);
  } else {
    const connect = tool.connection === "authenticated" ? authenticatedClient : routeClient;
    const client = await connect(validated, context);
    data = await tool.handler(client, validated, context);
  }
  return search ? findQueryText(data, search) : data;
}

/** 在当前拓展启用范围内执行工具，隔离并发服务的资源与模式 Hook。 */
function executeWithScope(
  toolName: WpApiToolName,
  input: WpApiToolInput,
  context: WpApiToolContext,
  parsed: boolean,
): Promise<unknown> {
  validateExtensions(context.extensions);
  const extensions = context.extensions === undefined ? undefined : [...context.extensions];
  return withExtensionScope(
    extensions,
    (name) => isToolEnabled(name, extensions),
    () => executeScopedTool(toolName, input, { ...context, extensions }, parsed),
  );
}

/** 已注册工具的参数已由 MCP 按同一份声明校验，无需重复解析批量数据。 */
export function executeRegisteredTool(name: WpApiToolName, input: WpApiToolInput, context: WpApiToolContext) {
  return executeWithScope(name, input, context, true);
}

/** 直接调用入口在当前扩展作用域内执行与 MCP 相同的严格校验。 */
export function executeWpApiTool(name: WpApiToolName, input: WpApiToolInput = {}, context: WpApiToolContext = {}) {
  return executeWithScope(name, input, context, false);
}
