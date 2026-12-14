import { extensionTools } from "#edition";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { ToolDefinition } from "./definition.js";
import { clientsTools } from "../tools/base/clients.js";
import { schemaTools } from "../tools/base/schema.js";
import { routesTools } from "../tools/base/routes.js";
import { resourcesTools } from "../tools/base/resources.js";
import { menusTools } from "../tools/base/menus.js";
import { settingsTools } from "../tools/base/settings.js";
import { linksTools } from "../tools/base/links.js";
import { mediaTools } from "../tools/base/media.js";
import { packagesTools } from "../tools/base/packages.js";

/** 先注册原生工具，再装配当前版本的拓展，工具名联合类型直接来自定义。 */
const definitions = [
  ...clientsTools,
  ...schemaTools,
  ...routesTools,
  ...resourcesTools,
  ...menusTools,
  ...settingsTools,
  ...linksTools,
  ...mediaTools,
  ...packagesTools,
  ...extensionTools
] as const;

/** 由已登记工具推导的名称集合。 */
export type WpApiToolName = typeof definitions[number]["name"];

/** 创建唯一索引，在注册任何 SDK 回调之前发现重复名称。 */
export function indexTools(tools: readonly ToolDefinition[]): ReadonlyMap<string, ToolDefinition> {
  const index = new Map<string, ToolDefinition>();
  for (const tool of tools) {
    if (index.has(tool.name)) throw new Error(`Duplicate MCP tool: ${tool.name}`);
    index.set(tool.name, tool);
  }
  return index;
}

/** 注册与直接执行共用此索引，避免按名称前缀推测能力。 */
export const tools = indexTools(definitions);
/** 对外只读工具名称列表。 */
export const WP_API_TOOL_NAMES = Object.freeze(definitions.map(tool => tool.name));
/** 兼容原有的按名称查询操作提示的接口。 */
export const WP_API_TOOL_ANNOTATIONS = Object.fromEntries(
  definitions.map(tool => [tool.name, tool.annotations])
) as Record<WpApiToolName, ToolAnnotations>;
