import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withExtensionScope } from "../../features/support/extension-scope.js";
import { measureToolCall, writeDiagnostic } from "../diagnostics.js";
import { isToolEnabled, validateExtensions } from "../extensions.js";
import { executeWpApiTool } from "../execution/execute.js";
import type { WpApiToolContext, WpApiToolInput } from "../types.js";
import { toToolResult } from "../result-presenter.js";
import { queryFindSchema } from "../support/query-find.js";
import { toolError } from "../support/tool-error.js";
import { resourceSchemas } from "../schemas/resources.js";
import { tools, WP_API_TOOL_NAMES, type WpApiToolName } from "./index.js";

/** 公共详情参数只在注册时添加一次。 */
const detail = z
  .enum(["overview", "full"])
  .optional()
  .describe("Overview by default. Full respects filters and paging.");
/** 仅声明支持响应内查找的工具接收此参数。 */
const find = queryFindSchema.optional().describe("Find snippets before trimming. No count or exportOnly.");

/** 统一记录诊断、交付结构化结果，并将执行异常转换为协议错误。 */
function createToolCallback(toolName: WpApiToolName, context: WpApiToolContext) {
  return async (input: WpApiToolInput) =>
    measureToolCall(
      toolName,
      async () => {
        try {
          const data = await executeWpApiTool(toolName, input, context);
          const requestedId = typeof input.id === "number" ? input.id : undefined;
          return await toToolResult(
            toolName,
            data,
            context,
            requestedId,
            input.detail === "full" ? "full" : "overview",
            input,
          );
        } catch (error) {
          const failure = toolError(error);
          return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(failure) }] };
        }
      },
      context.diagnostics ? writeDiagnostic : undefined,
    );
}

/** 在实例独立的拓展快照中构造动态参数并注册可见工具。 */
export function registerWpApiTools(server: McpServer, context: WpApiToolContext = {}): void {
  validateExtensions(context.extensions);
  const extensions = context.extensions?.slice();
  const snapshot = { ...context, extensions };
  /** 注册列表与本地模式目录使用相同的可见性规则。 */
  const enabled = (name: string) => isToolEnabled(name, extensions);
  withExtensionScope(extensions, enabled, () => {
    const resources = resourceSchemas();
    for (const name of WP_API_TOOL_NAMES) {
      if (!enabled(name)) continue;
      const tool = tools.get(name)!;
      server.registerTool(
        name,
        {
          /** 工具展示名称。 */
          title: tool.title,
          /** 操作说明与限制。 */
          description: tool.description,
          /** 领域副作用提示。 */
          annotations: tool.annotations,
          /** 当前作用域下的专属字段和公共参数。 */
          inputSchema: { ...tool.inputSchema(resources), ...(tool.supportsFind ? { find } : {}), detail },
          /** 业务结果统一交付到结构化结果字段。 */
          outputSchema: { result: z.unknown() },
        },
        createToolCallback(name, snapshot),
      );
    }
  });
}
