import { createContentResponseShape, createContentDataShape, createTaxonomyResponseShape, createTaxonomyWriteShape, type SchemaDefinition } from "../../base/schema/service.js";

/** 返回本拓展维护的模式定义，由宿主统一注入基础模式查询。 */
export function createExtensionSchemas(): Record<string, SchemaDefinition> {
  const contentResponse = createContentResponseShape();
  const contentData = createContentDataShape();
  const taxonomyResponse = createTaxonomyResponseShape();
  return {
product: {
      name: "product",
      title: "Jelly Catalog product",
      description: "Jelly Catalog products with media, attributes and site-defined meta.",
      remoteSchemaPath: "wp-json/wp/v2/product",
      mcpTools: ["wp_route_query", "wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_link_query", "wp_link_replace", "wp_seo_query", "wp_seo_update"],
      writeShape: {
        target: "{type:\"post\",resource:\"products\"}",
        id: "required positive integer for update/get/delete; omit for create",
        jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
        data: {
          ...contentData,
          categories: "positive integer[]; mapped to REST product_cat; [] clears assignments",
          meta: {
            _product_sku: "string; canonical product model/SKU",
            _product_videourl: "string; absolute video URL",
            product_file: "non-negative integer; download attachment ID; 0 clears it",
            _product_image_gallery: "comma-separated positive attachment IDs; empty string clears it",
            _product_attributes: "{name:string,value:string}[]",
            _product_faqs: "{name:string,value:string}[]; name is question and value is answer",
            "_jc_dynamic_<field_key>": "site-defined type and constraints; product OPTIONS schema"
          }
        }
      },
      responseShape: {
        ...contentResponse,
        product_cat: "integer[]; product category IDs",
        product_tag: "integer[]; product tag term IDs; read-only through the MCP catalog",
        meta: "object matching the Jelly Catalog product meta write shape, site-defined _jc_dynamic_* fields, plus fields registered by other plugins"
      },
      example: {
        target: { type: "post", resource: "products" },
        data: {
          title: "Catalog product",
          status: "draft",
          categories: [8],
          meta: {
            _product_sku: "JC-100",
            _product_image_gallery: "42,43",
            _product_attributes: [{ name: "Material", value: "Steel" }],
            _product_faqs: [{ name: "What is included?", value: "One complete unit." }]
          }
        }
      },
      notes: [
        "Dynamic _jc_dynamic_* field types and constraints are site-specific.",
        "product_tag is readable but cannot be created, updated or assigned by resource tools.",
        "Media fields reference existing attachment IDs. WooCommerce price/inventory fields are not part of Jelly Catalog."
      ]
    },
"product-category": {
      name: "product-category",
      title: "Jelly Catalog product category (product_cat)",
      description: "Jelly Catalog product_cat taxonomy with marketing, media and layout meta.",
      remoteSchemaPath: "wp-json/wp/v2/product_cat",
      mcpTools: ["wp_route_query", "wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_seo_query", "wp_seo_update"],
      writeShape: {
        ...createTaxonomyWriteShape("product-categories"),
        data: {
          name: "string; required when creating a term",
          slug: "string",
          description: "string",
          parent: "non-negative integer; 0 removes the parent",
          metaFile: "string; local JSON file containing the complete term meta object",
          meta: {
            thumbnail_id: "non-negative integer; category thumbnail attachment ID",
            banner_id: "non-negative integer; category banner attachment ID",
            category_h1_title: "string",
            category_subtitle: "string",
            category_why_choose_title: "string",
            category_why_choose: "string; safe HTML",
            category_advantages: "string; safe HTML",
            category_applications_title: "string",
            category_applications: "{title:string,description:string,image_id:integer,link_url:string}[]",
            category_cta_title: "string",
            category_buying_guide_title: "string",
            category_buying_guide: "string; safe HTML",
            category_faq_title: "string",
            product_cat_faqs: "{name:string,value:string}[]",
            "_jc_dynamic_<field_key>": "site-defined type and constraints; product_cat OPTIONS schema"
          }
        }
      },
      responseShape: {
        ...taxonomyResponse,
        meta: "object including Jelly Catalog category marketing/media meta, site-defined _jc_dynamic_* fields, and other registered term meta"
      },
      example: {
        target: { type: "taxonomy", resource: "product-categories" },
        data: {
          name: "Industrial Pumps",
          parent: 0,
          meta: {
            thumbnail_id: 42,
            category_h1_title: "Industrial Pumps",
            category_applications: [{ title: "Chemical plants", description: "Transfer applications", image_id: 43, link_url: "/contact/" }],
            category_cta_title: "Request a quote"
          }
        }
      },
      notes: [
        "Dynamic _jc_dynamic_* field types and constraints are site-specific.",
        "Category content has no parent inheritance. Deletion requires force=true.",
        "Clearing values depend on the field type: empty string, [], 0 or string 0."
      ]
    }
  };
}
