import type { ToolDefinition } from "./definition.js";
import { clientsTools } from "../tools/base/clients.js";
import { schemaTools } from "../tools/base/schema.js";
import { registryTools } from "../tools/base/registry.js";
import { routesTools } from "../tools/base/routes.js";
import { postsTools, termsTools } from "../tools/base/resources.js";
import { menusTools } from "../tools/base/menus.js";
import { settingsTools } from "../tools/base/settings.js";
import { mediaTools } from "../tools/base/media.js";
import { packagesTools } from "../tools/base/packages.js";

/** 基础工具列表独立于宿主后续装配的扩展。 */
const definitions = [
  ...clientsTools,
  ...schemaTools,
  ...routesTools,
  ...registryTools,
  ...postsTools,
  ...termsTools,
  ...menusTools,
  ...settingsTools,
  ...mediaTools,
  ...packagesTools,
] as const;

/** 由已登记工具推导的名称集合。 */
export type WpApiToolName = (typeof definitions)[number]["name"] | `wp_${string}`;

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
export let tools = indexTools(definitions);
/** 对外只读工具名称列表。 */
export let WP_API_TOOL_NAMES: readonly WpApiToolName[] = Object.freeze(definitions.map((tool) => tool.name));
/** 防止嵌套安装时外层快照覆盖已提交的工具。 */
let installing = false;
/** 先检查完整索引，再执行扩展注册并一次性发布工具快照。 */
export function installTools(additions: readonly ToolDefinition[], setup: () => void) {
  const next = indexTools([...tools.values(), ...additions]);
  if (installing) throw new TypeError("Nested extension registration is not supported.");
  installing = true;
  try {
    setup();
  } finally {
    installing = false;
  }
  tools = next;
  WP_API_TOOL_NAMES = Object.freeze([...next.keys()] as WpApiToolName[]);
}
