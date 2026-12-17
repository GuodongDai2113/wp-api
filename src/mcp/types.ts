import type { WordPressClientContext, WordPressClientInput } from "../accounts/index.js";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";

/** MCP 工具收到的原始 JSON 对象。 */
export type WpApiToolInput = Record<string, unknown>;

/** 可注入的 WordPress 连接解析函数签名，包含客户端与业务上下文。 */
export type ResolveWordPressClientImpl = (
  input: WordPressClientInput,
  context?: WordPressClientContext,
) => Promise<WordPressClient>;

/** 执行 MCP 工具时允许注入的运行上下文。 */
export interface WpApiToolContext extends WordPressClientContext {
  /** 是否向标准错误输出脱敏的工具调用统计。 */
  diagnostics?: boolean;
  /** 启用的拓展列表；省略启用全部拓展，空数组关闭拓展，base 工具始终启用。 */
  extensions?: string[];
  /** 在默认工作目录之外，额外允许 MCP 工具读取或写入的本地目录。 */
  allowedLocalRoots?: string[];
  /** 通用结果文件保存目录。 */
  resultDirectory?: string;
  /** 拓展文档 文件的最大字节数；默认 10 MiB。 */
  maxDocumentBytes?: number;
  /** 覆盖 WordPress 连接解析函数，主要用于不访问真实配置与网络的测试。 */
  resolveClientImpl?: ResolveWordPressClientImpl;
}
