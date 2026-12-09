/** 可选领域工具组；基础连接、模式查询、路由工具始终保留。 */
export const TOOL_GROUPS = ["resources", "menus", "settings", "seo", "media", "elementor", "packages", "inquiry"] as const;

/** 启动时校验工具组，空数组表示仅基础工具，不存在的组立即报错。 */
export function validateToolGroups(groups: readonly string[] | undefined): void {
  if (groups !== undefined && (!Array.isArray(groups) || groups.some((group) => !(TOOL_GROUPS as readonly string[]).includes(group)))) {
    throw new TypeError(`toolGroups must contain only: ${TOOL_GROUPS.join(", ")}.`);
  }
}

/** 根据固定前缀判定注册集合，未配置时保留所有工具。 */
export function isToolEnabled(name: string, groups: readonly string[] | undefined): boolean {
  if (groups === undefined) return true;
  const prefixes: Record<string, string> = { resource: "resources", menu: "menus", settings: "settings", seo: "seo", media: "media", elementor: "elementor", packages: "packages", inquiry: "inquiry" };
  const group = prefixes[name.split("_")[1]];
  return group === undefined || groups.includes(group);
}
/** 管理 MCP 工具分组与启用策略。 */
