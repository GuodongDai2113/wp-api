/** MCP 服务装配层的公共出口。 */
export * from "./extensions.js";
export * from "./instructions.js";
export * from "./types.js";
export { WP_API_TOOL_NAMES, type WpApiToolName } from "./registry/index.js";
export { executeWpApiTool } from "./execution/execute.js";
export * from "./server.js";
