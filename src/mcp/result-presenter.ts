import { formatToolResult, type ToolOutputDetail } from "./presentation/overview.js";
import { summarizeDelivery, hasExecutionError } from "./presentation/receipt.js";
export type { ToolOutputDetail } from "./presentation/overview.js";
import type { WpApiToolName } from "./registry/index.js";
import type { WpApiToolContext, WpApiToolInput } from "./types.js";

/**
 * 领域操作完成后独立交付结果。序列化失败不抹掉已知回执，也不把失败误报为远端未执行。
 * isError 表示需要处理交付问题；明确要求先核查远端，禁止盲目重跑写入。
 */
export async function toToolResult(
  toolName: WpApiToolName,
  data: unknown,
  _context: WpApiToolContext,
  requestedId?: number,
  detail: ToolOutputDetail = "overview",
  input: WpApiToolInput = {},
) {
  try {
    const result = formatToolResult(toolName, data, detail, input);
    return hasExecutionError(toolName, data, requestedId) ? { ...result, isError: true } : result;
  } catch {
    const receipt = {
      domainCompleted: true,
      deliveryError: {
        code: "result_delivery_failed",
        message:
          "Operation returned, but result delivery failed. Remote writes may already be applied; the receipt contains known outcomes.",
      },
      summary: summarizeDelivery(toolName, data, requestedId),
    };
    return {
      isError: true,
      structuredContent: { result: receipt },
      content: [{ type: "text" as const, text: JSON.stringify(receipt) }],
    };
  }
}
