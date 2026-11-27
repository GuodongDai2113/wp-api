import { WordPressError } from "../../core/index.js";
/** 将未知异常转换为有界错误，不向会话暴露 HTML 页面或调用堆栈。 */
export function toolError(error: unknown): { code: string; message: string; next: string } {
  const raw = error instanceof Error ? error.message : "Tool execution failed.";
  const message = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const upstreamCode = error instanceof WordPressError ? error.wordpressCode : typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return {
    code: typeof upstreamCode === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(upstreamCode) ? upstreamCode : "tool_execution_failed",
    message: message.length > 800 ? `${message.slice(0, 800)}…` : message,
    next: "Check the input and connection. If this was a write, verify remote state before retrying; do not repeat a create or entire batch blindly."
  };
}
/** 将未知异常转换为 MCP 工具错误。 */
