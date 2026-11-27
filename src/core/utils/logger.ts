/** 核心通信层支持的日志级别。 */
export type LogLevel = "debug" | "info" | "warn" | "error";

/** 可替换的结构化日志接口。 */
export interface Logger {
  /** 输出仅用于开发排查的调试日志。 */
  debug(message: string, context?: Readonly<Record<string, unknown>>): void;
  /** 输出正常运行过程中的信息日志。 */
  info(message: string, context?: Readonly<Record<string, unknown>>): void;
  /** 输出不阻断流程的警告日志。 */
  warn(message: string, context?: Readonly<Record<string, unknown>>): void;
  /** 输出操作失败时的错误日志。 */
  error(message: string, context?: Readonly<Record<string, unknown>>): void;
}

/** 创建默认控制台日志器，并确保敏感字段不会直接输出。 */
export function createConsoleLogger(debugEnabled: boolean = false): Logger {
  /** 清理 URL 查询参数中的常见敏感字段。 */
  function sanitizeUrl(value: string): string {
    try {
      const url = new URL(value);
      for (const key of url.searchParams.keys()) {
        if (/authorization|password|credential|token|secret|key/i.test(key)) {
          url.searchParams.set(key, "[REDACTED]");
        }
      }
      return url.toString();
    } catch {
      return value;
    }
  }

  /** 清理日志上下文中的常见敏感字段。 */
  function sanitize(context?: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> | undefined {
    if (!context) return undefined;
    const safe = { ...context };
    for (const key of Object.keys(safe)) {
      if (/authorization|password|credential|token|secret/i.test(key)) safe[key] = "[REDACTED]";
      else if (key.toLowerCase() === "url" && typeof safe[key] === "string") safe[key] = sanitizeUrl(safe[key]);
    }
    return safe;
  }

  /** 按日志级别向控制台写入结构化消息。 */
  function write(level: LogLevel, message: string, context?: Readonly<Record<string, unknown>>): void {
    if (level === "debug" && !debugEnabled) return;
    const method = level === "debug" ? "debug" : level === "info" ? "info" : level;
    console[method](`[wp-api] ${message}`, sanitize(context));
  }

  return {
    debug: (message, context) => write("debug", message, context),
    info: (message, context) => write("info", message, context),
    warn: (message, context) => write("warn", message, context),
    error: (message, context) => write("error", message, context)
  };
}

/** 不产生任何输出的默认空日志器。 */
export const silentLogger: Logger = Object.freeze({
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
});

