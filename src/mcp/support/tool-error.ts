import { WordPressError } from "@jellydai/wp-ts-sdk/client";
/** 将未知异常转换为完整错误消息，不向会话暴露 HTML 页面或调用堆栈。 */
export function toolError(error: unknown): { code: string; message: string } {
  const raw = error instanceof Error ? error.message : "Tool execution failed.";
  const message = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const upstreamCode =
    error instanceof WordPressError
      ? error.wordpressCode
      : typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
  return {
    code:
      typeof upstreamCode === "string" && /^[a-zA-Z0-9_-]+$/.test(upstreamCode)
        ? upstreamCode
        : "tool_execution_failed",
    message,
  };
}
