import { withExtensionScope } from "../../features/support/extension-scope.js";
import { resolveProjection } from "../../features/support/projection.js";
import { isToolEnabled, validateExtensions } from "../extensions.js";
import { tools, type WpApiToolName } from "../registry/index.js";
import type { WpApiToolInput, WpApiToolContext } from "../types.js";
import { findQueryText, queryFindSchema } from "../support/query-find.js";
import { getQueryOverviewFields } from "../support/query-projection.js";
import { authenticatedClient, routeClient } from "./client.js";
import { validateToolLocalPaths } from "./local-path.js";

/** 按定义选择连接并执行一次业务操作，文本查找只处理该次返回的数据。 */
async function executeScopedTool(toolName: WpApiToolName, input: WpApiToolInput, context: WpApiToolContext) {
  const tool = tools.get(toolName);
  if (!tool) throw new Error(`Unknown MCP tool: ${String(toolName)}`);
  if (!isToolEnabled(toolName, context.extensions)) throw new Error(`Extension tool is disabled: ${toolName}`);
  const { find, detail, ...domainInput } = input;
  if (find !== undefined && (!tool.supportsFind || input.operation === "count" || input.exportOnly === true)) {
    throw new TypeError("find requires a query tool with an inline, non-count result.");
  }
  const search = find === undefined ? undefined : queryFindSchema.parse(find);
  // 直接调用保留旧版 summary 别名，协议只公开 overview 和 full。
  if (detail !== undefined && !["overview", "full", "summary"].includes(String(detail))) {
    throw new TypeError("detail must be overview or full.");
  }
  if (input.fields !== undefined) {
    if (!["wp_resource_query", "wp_media_query"].includes(toolName)
      || !["get", "list"].includes(String(input.operation)) || input.exportOnly === true) {
      throw new TypeError("fields requires resource/media get or list with an inline result.");
    }
    resolveProjection({ fields: input.fields as string[] }, [], "full");
  }

  const mode = search ? "full" : detail;
  const overviewFields = search ? undefined : getQueryOverviewFields(toolName, input);
  if (overviewFields) domainInput.fields = overviewFields;
  if (tool.projection === "native") domainInput.detail = mode;
  if (tool.projection === "summary" && input.jsonFile === undefined) {
    domainInput.detail = mode === "full" ? "full" : "summary";
  }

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
export function executeWpApiTool(toolName: WpApiToolName, input: WpApiToolInput = {}, context: WpApiToolContext = {}): Promise<unknown> {
  validateExtensions(context.extensions);
  const extensions = context.extensions === undefined ? undefined : [...context.extensions];
  return withExtensionScope(extensions, name => isToolEnabled(name, extensions), () => executeScopedTool(toolName, input, { ...context, extensions }));
}
