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

/** 仅查询工具支持在概览和完整结果之间切换。 */
const detail = z.enum(["overview", "full"]).optional();
/** 仅声明支持响应内查找的工具接收此参数。 */
const find = queryFindSchema.optional();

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
      const shape = { ...tool.inputSchema(resources), ...(tool.query ? { find, detail } : {}) };
      server.registerTool(
        name,
        {
          /** 工具展示名称。 */
          title: tool.title,
          /** 操作说明与限制。 */
          description: tool.description,
          /** 领域副作用提示。 */
          annotations: tool.annotations,
          /** 资源查询与写入工具严格拒绝未知字段，避免筛选条件或废弃参数被忽略。 */
          inputSchema: !tool.query || tool.localPath === "listOutput" ? z.object(shape).strict() : shape,
          /** 业务结果统一交付到结构化结果字段。 */
          outputSchema: { result: z.unknown() },
        },
        createToolCallback(name, snapshot),
      );
    }
  });
}
