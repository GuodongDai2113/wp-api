import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readProjectPackageVersion } from "../project.js";
import { WP_API_SERVER_INSTRUCTIONS } from "./instructions.js";
import type { WpApiToolContext } from "./types.js";
import { registerWpApiTools } from "./registry/register.js";

export { registerWpApiTools };
export { WP_API_TOOL_ANNOTATIONS } from "./registry/index.js";

/** 创建已经注册 wp-api 工具的 MCP server 实例，并在初始化响应中提供服务级调用指引。 */
export function createWpApiMcpServer(context: WpApiToolContext = {}): McpServer {
  const server = new McpServer({
    name: "wp-api",
    version: readProjectPackageVersion()
  }, {
    /** 向 MCP 客户端说明跨工具工作流、结果读取和写入恢复约定。 */
    instructions: WP_API_SERVER_INSTRUCTIONS
  });
  registerWpApiTools(server, context);
  return server;
}

/** 使用 stdio transport 启动 wp-api MCP server。 */
export async function startStdioServer(context: WpApiToolContext = {}): Promise<void> {
  const server = createWpApiMcpServer(context);
  await server.connect(new StdioServerTransport());
}
