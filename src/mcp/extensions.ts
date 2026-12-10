/** 内置拓展名称；基础业务始终启用。 */
export const EXTENSION_NAMES = ["seo", "elementor", "inquiries", "packages", "product", "editor"] as const;

/** 启动时校验拓展，空数组表示仅基础工具，不存在的拓展立即报错。 */
export function validateExtensions(groups: readonly string[] | undefined): void {
  if (groups !== undefined && (!Array.isArray(groups) || groups.some((group) => !(EXTENSION_NAMES as readonly string[]).includes(group)))) {
    throw new TypeError(`extensions must contain only: ${EXTENSION_NAMES.join(", ")}.`);
  }
}

/** 仅按拓展前缀控制启停；省略配置启用全部拓展，空数组关闭全部拓展。 */
export function isToolEnabled(name: string, groups: readonly string[] | undefined): boolean {
  if (groups === undefined) return true;
  // 包安装属于拓展；同前缀的原生查询和插件启停始终保留。
  if (name === "wp_packages_install") return groups.includes("packages");
  const prefixes: Record<string, string> = {
    /** SEO 拓展工具。 */
    seo: "seo",
    /** Elementor 拓展工具。 */
    elementor: "elementor",
    /** 询盘拓展工具。 */
    inquiry: "inquiries"
  };
  const group = prefixes[name.split("_")[1]];
  return group === undefined || groups.includes(group);
}
/** 根据拓展归属判定 MCP 工具可用性。 */
