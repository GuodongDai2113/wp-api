import { registerSchemaHook } from "../../base/schema/service.js";

/** 为可使用 SEO 工具的模式附加工具关联，原生模式无需认识 SEO 拓展。 */
export function registerSeoSchemaHook(): void {
  registerSchemaHook("seo:resource-tools", definition => {
    if (["post", "page", "category", "product", "product-category"].includes(definition.name)) {
      definition.mcpTools = [...new Set([...definition.mcpTools, "wp_seo_query", "wp_seo_update"])];
    }
    return definition;
  });
}
