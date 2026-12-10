import { createContentResponseShape, createContentDataShape, createTaxonomyResponseShape, createTaxonomyWriteShape, type SchemaDefinition } from "../../base/schema/service.js";

/** 返回本拓展维护的模式定义，由宿主统一注入基础模式查询。 */
export function createExtensionSchemas(): Record<string, SchemaDefinition> {
  const contentResponse = createContentResponseShape();
  const contentData = createContentDataShape();
  const taxonomyResponse = createTaxonomyResponseShape();
  return {
"seo-meta": {
      name: "seo-meta",
      title: "Rank Math SEO meta",
      description: "Rank Math title, description and focus keyword.",
      remoteSchemaPath: null,
      mcpTools: ["wp_seo_query", "wp_seo_update"],
      writeShape: {
        resource: "posts, pages, products, categories, or product-categories",
        id: "required positive resource ID",
        title: "string; mapped to rank_math_title; empty string clears it",
        description: "string; mapped to rank_math_description; empty string clears it",
        focusKeyword: "string; mapped to rank_math_focus_keyword; empty string clears it"
      },
      responseShape: {
        id: "integer",
        resource: "resource name",
        rank_math_title: "string",
        rank_math_description: "string",
        rank_math_focus_keyword: "string"
      },
      example: { resource: "pages", id: 20, title: "SEO title", description: "SEO description", focusKeyword: "primary keyword" },
      notes: [
        "Requires REST-writable Rank Math string meta registered by Jelly SEO or an equivalent plugin.",
        "Export format: [{id,title,description,focusKeyword}], compatible with update jsonFile. Export covers all matches; inline results remain paginated.",
        "Each update requires at least one SEO field; empty strings clear values."
      ]
    }
  };
}
