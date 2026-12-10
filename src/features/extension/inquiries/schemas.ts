import { createContentResponseShape, createContentDataShape, createTaxonomyResponseShape, createTaxonomyWriteShape, type SchemaDefinition } from "../../base/schema/service.js";

/** 返回本拓展维护的模式定义，由宿主统一注入基础模式查询。 */
export function createExtensionSchemas(): Record<string, SchemaDefinition> {
  const contentResponse = createContentResponseShape();
  const contentData = createContentDataShape();
  const taxonomyResponse = createTaxonomyResponseShape();
  return {
inquiry: {
      name: "inquiry",
      title: "Jelly Inquiry submission",
      description: "Read-only, non-spam Jelly Inquiry submissions.",
      remoteSchemaPath: "wp-json/jelly-inquiry/v1/inquiries",
      mcpTools: ["wp_inquiry_query"],
      writeShape: {
        list: {
          search: "string; matches submission content, page title, or country",
          page: "positive integer; starts at 1",
          perPage: "integer 1-100; defaults to 20",
          startDate: "string YYYY-MM-DD; inclusive created_at lower bound",
          endDate: "string YYYY-MM-DD; inclusive created_at upper bound",
          orderBy: "id | created_at | page_title | country; defaults to created_at",
          order: "ASC | DESC; defaults to DESC"
        },
        get: {
          id: "required positive inquiry ID"
        }
      },
      responseShape: {
        list: "{total:integer, total_pages:integer, current_page:integer, per_page:integer, data:Inquiry[]}",
        inquiry: {
          id: "integer",
          content: "{name:string, email:string, company?:string, phone?:string, message:string, trigger_heading?:string, trigger_button?:string, [field:string]:string}",
          is_read: "boolean",
          tags: "string[]; spam and traffic-source labels",
          country: "string; IPInfo country name or code, or unknown",
          page_title: "string; page where the form was submitted",
          page_url: "string; page URL where the form was submitted",
          created_at: "string; MySQL datetime in site timezone"
        }
      },
      example: {
        list: { page: 1, perPage: 20, orderBy: "created_at", order: "DESC" },
        get: { id: 9 }
      },
      notes: [
        "Requires active Jelly Inquiry and manage_options permission.",
        "Only is_spam=0 records are returned. Sanitized custom form fields remain in content.",
        "IP, user agent, origin and spam-review fields are not exposed."
      ]
    }
  };
}
