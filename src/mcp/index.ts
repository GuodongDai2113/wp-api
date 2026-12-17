/** MCP 服务装配层的公共出口。 */
export * from "./extensions.js";
export * from "./instructions.js";
export * from "./types.js";
export { WP_API_TOOL_NAMES, type WpApiToolName } from "./registry/index.js";
export { executeWpApiTool } from "./execution/execute.js";
export * from "./server.js";

/** 宿主提供的注册、参数构造和结果交付接口。 */
export { registerWpApiExtension, type WpApiExtension } from "./edition.js";
export { remote, type ToolDefinition } from "./registry/definition.js";
export { toToolResult } from "./result-presenter.js";
export * from "./schemas/common.js";
