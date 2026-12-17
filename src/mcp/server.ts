import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readProjectPackageVersion } from "../project.js";
import { WP_API_SERVER_INSTRUCTIONS } from "./instructions.js";
import type { WpApiToolContext } from "./types.js";
import { registerWpApiTools } from "./registry/register.js";

export { registerWpApiTools };

/** 自定义 MCP 初始化信息，省略时使用基础包身份和指引。 */
export interface ServerIdentity {
  /** MCP 服务名称。 */ name: string;
  /** 对外报告的版本。 */ version: string;
  /** 扩展版可覆盖默认工作流指引。 */ instructions?: string;
}
/** 创建已经注册 wp-api 工具的 MCP server 实例，并在初始化响应中提供服务级调用指引。 */
export function createWpApiMcpServer(context: WpApiToolContext = {}, identity?: ServerIdentity): McpServer {
  const server = new McpServer(
    {
      name: identity?.name ?? "wp-api",
      version: identity?.version ?? readProjectPackageVersion(),
    },
    {
      /** 向 MCP 客户端说明跨工具工作流、结果读取和写入恢复约定。 */
      instructions: identity?.instructions ?? WP_API_SERVER_INSTRUCTIONS,
    },
  );
  registerWpApiTools(server, context);
  return server;
}

/** 使用 stdio transport 启动 wp-api MCP server。 */
export async function startStdioServer(context: WpApiToolContext = {}, identity?: ServerIdentity): Promise<void> {
  const server = createWpApiMcpServer(context, identity);
  await server.connect(new StdioServerTransport());
}
