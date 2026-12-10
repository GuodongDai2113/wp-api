import { registerSchemaHook } from "../../base/schema/service.js";

/** 为原生页面附加 Elementor 交换工具说明，由拓展负责声明适用范围。 */
export function registerElementorSchemaHook(): void {
  registerSchemaHook("elementor:page-tools", definition => {
    if (definition.name === "page") {
      definition.mcpTools = [...new Set([...definition.mcpTools, "wp_elementor_pull", "wp_elementor_push"])];
    }
    return definition;
  });
}
