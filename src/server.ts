/**
 * MCP 服务装配入口。
 *
 * 具体工具注册由 `mcp/` 模块集中提供，此文件只公开稳定的服务装配入口。
 */
export { createWpApiMcpServer, startStdioServer } from "./mcp/server.js";
