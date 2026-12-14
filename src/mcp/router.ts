/** 保留原有工具执行入口和类型导出。 */
export * from "./types.js";
export { WP_API_TOOL_NAMES, type WpApiToolName } from "./registry/index.js";
export { executeWpApiTool } from "./execution/execute.js";
