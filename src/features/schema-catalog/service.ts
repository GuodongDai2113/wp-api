/** 可通过本地模式目录查询的 WordPress、Jelly 插件与 Elementor 模式名称。 */
export const WP_SCHEMA_NAMES = [
  "post",
  "page",
  "elementor-library",
  "product",
  "category",
  "product-category",
  "menu",
  "settings",
  "media",
  "inquiry",
  "seo-meta",
  "elementor-page"
] as const;

/** 可通过本地模式目录查询的模式名称联合类型。 */
export type WpSchemaName = typeof WP_SCHEMA_NAMES[number];

/** 本地模式定义可按需返回的片段名称。 */
export const WP_SCHEMA_SECTIONS = ["overview", "write", "response", "example", "full"] as const;

/** 本地模式定义片段名称联合类型。 */
export type WpSchemaSection = typeof WP_SCHEMA_SECTIONS[number];

/** 本地模式目录工具接收的输入。 */
export interface SchemaQueryInput {
  /** 概览返回说明，完整模式在未指定片段时返回完整定义。 */
  detail?: "overview" | "full";
  /** 要查询的模式名称；省略时返回全部可用模式摘要。 */
  schema?: string;
  /** 要返回的最小模式片段；默认只返回概览。 */
  section?: string;
}

/** 单个模式的稳定说明。 */
export interface SchemaDefinition {
  /** 模式目录中的唯一名称。 */
  name: WpSchemaName;
  /** 面向 Agent 展示的模式标题。 */
  title: string;
  /** 模式用途和适用边界。 */
  description: string;
  /** 可传给 `wp_api_route` 的实时 REST 路径；纯本地模式可以为空。 */
  remoteSchemaPath: string | null;
  /** 可操作该模式的 MCP 工具名称。 */
  mcpTools: string[];
  /** MCP 写入输入或模式本体的 JSON 风格字段定义。 */
  writeShape: Record<string, unknown>;
  /** 常见远程响应字段或工具返回字段定义。 */
  responseShape: Record<string, unknown>;
  /** 可直接参考并按实际 ID 和内容修改的调用示例。 */
  example: Record<string, unknown>;
  /** 使用该模式时必须注意的约束和补充说明。 */
  notes: string[];
}

/** 模式目录列表中的轻量摘要。 */
export interface SchemaSummary {
  /** 模式目录中的唯一名称。 */
  name: WpSchemaName;
  /** 面向 Agent 展示的模式标题。 */
  title: string;
  /** 可用于查询目标站点实时定义的 REST 路径。 */
  remoteSchemaPath: string | null;
}

/** 单个模式默认返回的轻量概览。 */
export interface SchemaOverview extends SchemaSummary {
  /** 模式用途和适用边界。 */
  description: string;
}

/** 单个按需模式片段的稳定包装。 */
export interface SchemaSectionResult {
  /** 模式目录中的唯一名称。 */
  name: WpSchemaName;
  /** 当前返回的模式片段名称。 */
  section: Exclude<WpSchemaSection, "overview" | "full">;
  /** 片段对应的字段模式或调用示例。 */
  value: Record<string, unknown>;
}

/** 构造 WordPress 内容资源共用的响应字段定义。 */
function createContentResponseShape(): Record<string, unknown> {
  return {
    id: "integer; WordPress resource ID",
    date: "string; local publication date",
    date_gmt: "string; GMT publication date",
    modified: "string; local modification date",
    slug: "string",
    status: "string; for example publish, draft, pending, private, or future",
    link: "string; public permalink",
    title: "{raw?:string, rendered:string}",
    content: "{raw?:string, rendered:string, protected?:boolean}",
    excerpt: "{raw?:string, rendered:string, protected?:boolean}",
    featured_media: "integer; attachment ID",
    meta: "object; fields registered by WordPress and active plugins"
  };
}

/** 构造文章、页面和产品共用的 MCP data 字段定义。 */
function createContentDataShape(): Record<string, unknown> {
  return {
    title: "string",
    slug: "string",
    status: "string",
    excerpt: "string",
    content: "string; inline content takes precedence over contentFile",
    contentFile: "string; local readable file path",
    gutenberg: "boolean; convert resolved HTML to Gutenberg block markup",
    featuredMedia: "non-negative integer; 0 clears the featured image",
    meta: "object; only fields registered with show_in_rest are writable; do not combine with metaFile",
    metaFile: "string; local JSON meta object; mutually exclusive with meta"
  };
}

/** 构造 WordPress taxonomy 资源共用的响应字段定义。 */
function createTaxonomyResponseShape(): Record<string, unknown> {
  return {
    id: "integer; term ID",
    count: "integer; assigned resource count",
    description: "string",
    link: "string; public archive URL",
    name: "string",
    slug: "string",
    taxonomy: "string",
    parent: "integer; present for hierarchical taxonomies",
    meta: "object; registered term meta fields"
  };
}

/** 构造标准层级 taxonomy 的 MCP 写入模式定义。 */
function createTaxonomyWriteShape(resource: "categories" | "product-categories"): Record<string, unknown> {
  return {
    target: `{type:"taxonomy",resource:"${resource}"}`,
    id: "required positive integer for update/get/delete; omit for create",
    jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
    data: {
      name: "string; required when creating a term",
      slug: "string",
      description: "string",
      parent: "non-negative integer; 0 removes the parent",
      meta: "object; only registered REST term meta fields are writable; do not combine with metaFile",
      metaFile: "string; local JSON file containing the complete term meta object"
    },
    force: "delete only; must be true because taxonomy terms have no trash"
  };
}

/** 返回完整的本地模式定义表。 */
function createSchemaCatalog(): Record<WpSchemaName, SchemaDefinition> {
  const contentResponse = createContentResponseShape();
  const contentData = createContentDataShape();
  const taxonomyResponse = createTaxonomyResponseShape();

  return {
    post: {
      name: "post",
      title: "WordPress post",
      description: "WordPress posts with categories and registered meta.",
      remoteSchemaPath: "wp-json/wp/v2/posts",
      mcpTools: ["wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_seo_link_query", "wp_seo_link_replace", "wp_seo_query", "wp_seo_update"],
      writeShape: {
        target: "{type:\"post\",resource:\"posts\"}",
        id: "required positive integer for update/get/delete; omit for create",
        jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
        data: {
          ...contentData,
          categories: "positive integer[]; [] clears all post categories"
        }
      },
      responseShape: {
        ...contentResponse,
        categories: "integer[]; post category term IDs",
        tags: "integer[]; native post tag IDs"
      },
      example: {
        target: { type: "post", resource: "posts" },
        data: {
          title: "Article title",
          status: "draft",
          content: "<p>Article body</p>",
          gutenberg: true,
          featuredMedia: 42,
          categories: [3]
        }
      },
      notes: [
        "Raw title/content/excerpt require context=edit and edit permission. Plugin fields vary by site."
      ]
    },
    page: {
      name: "page",
      title: "WordPress page",
      description: "WordPress pages with optional Jelly Editor layout meta.",
      remoteSchemaPath: "wp-json/wp/v2/pages",
      mcpTools: ["wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_seo_link_query", "wp_seo_link_replace", "wp_seo_query", "wp_seo_update", "wp_elementor_pull", "wp_elementor_push"],
      writeShape: {
        target: "{type:\"post\",resource:\"pages\"}",
        id: "required positive integer for update/get/delete; omit for create",
        jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
        data: {
          ...contentData,
          meta: {
            custom_layout_enabled: "string enum 0 or 1; enables the Jelly Editor page custom layout when set to 1",
            custom_layout_html: "string; custom layout HTML sanitized with WordPress safe post HTML rules; empty string clears it",
            custom_layout_css: "string; multiline custom layout CSS with HTML tags removed; empty string clears it"
          }
        }
      },
      responseShape: {
        ...contentResponse,
        parent: "integer; parent page ID",
        menu_order: "integer",
        template: "string; page template filename",
        meta: "object; includes Jelly Editor custom_layout_enabled, custom_layout_html, and custom_layout_css when active"
      },
      example: {
        target: { type: "post", resource: "pages" },
        data: {
          title: "Landing page",
          status: "draft",
          content: "<h1>Landing page</h1>",
          featuredMedia: 42,
          meta: {
            custom_layout_enabled: "1",
            custom_layout_html: "<section class=\"hero\"><h1>Landing page</h1></section>",
            custom_layout_css: ".hero { padding: 4rem 1rem; }"
          }
        }
      },
      notes: [
        "Jelly Editor layout meta requires edit_post permission.",
        "Resource writes support the listed fields; parent, template, menu_order and author are not exposed as write parameters."
      ]
    },
    /** 根据本机 Elementor 4.3.1 与 Elementor Pro 4.4.1 源码说明模板库及其 meta；远端约束以实时 REST schema 为准。 */
    "elementor-library": {
      name: "elementor-library",
      title: "Elementor template library",
      description: "Elementor templates and Kits; element content is stored in meta._elementor_data.",
      remoteSchemaPath: "wp-json/wp/v2/elementor_library",
      mcpTools: ["wp_api_route", "wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_elementor_pull", "wp_elementor_push", "wp_elementor_kit_query"],
      writeShape: {
        target: '{type:"post",resource:"elementor_library"}',
        id: "required positive integer for get/update/delete; omit for create",
        jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
        /** 模板库只列出本机文章类型支持且资源工具可提交的通用字段。 */
        data: {
          /** WordPress 模板标题，不是模板 JSON 中的元素内容。 */
          title: "string; 模板标题",
          /** 模板的 WordPress 别名。 */
          slug: "string; WordPress slug",
          /** 草稿或发布状态仍受 WordPress 权限约束。 */
          status: "string; 通常为 draft 或 publish；发布并不自动配置显示条件",
          /** 模板预览特色图的附件 ID。 */
          featuredMedia: "non-negative integer; 特色图附件 ID，0 清空",
          /** 与内联 meta 互斥的本地文件，内容是 meta 对象而不是完整 Elementor 模板文件。 */
          metaFile: "string; 本地 JSON meta 对象文件，与 meta 互斥；不是 {title,type,version,page_settings,content} 模板文件",
          /** 本机 wp-rest 模块注册的核心字段；内部辅助字段见 notes，不承诺通用 REST 可写。 */
          meta: {
            /** Elementor 编辑器启用标记。 */
            _elementor_edit_mode: 'string enum "" | "builder"; 使用 Elementor 编辑时设为 builder',
            /** 模板类型枚举来自当前站点已注册的文档类。 */
            _elementor_template_type: "string; site-registered type or empty string, e.g. page, section, kit, header, footer, popup",
            /** REST 接口接收字符串，字符串内才是元素对象数组。 */
            _elementor_data: "string; element array JSON-encoded once, e.g. \"[]\"; elements contain id/elType/settings/elements and widgetType for widgets; not a template object",
            /** 文档级设置保留对象结构，与元素自身 settings 不同。 */
            _elementor_page_settings: "object; document settings, replaced as a whole; keys depend on site/document type; Kits contain global colors and typography",
            /** Pro 条件使用斜线分隔的字符串数组，实际 REST 注册仍需现场确认。 */
            _elementor_conditions: "string[]; Pro conditions, e.g. [\"include/general\"] or [\"exclude/singular/post/42\"]; [] clears, not site-wide; REST availability varies"
          }
        }
      },
      responseShape: {
        ...contentResponse,
        /** WordPress 类型与 Elementor 模板类型是不同字段。 */
        type: "elementor_library; 具体模板类型读取 meta._elementor_template_type",
        /** 核心 meta 仅在编辑上下文暴露；未请求编辑上下文不能推断字段不存在。 */
        meta: "object; core Elementor meta requires context=edit; list overview omits meta; detail=full does not change context"
      },
      example: {
        target: { type: "post", resource: "elementor_library" },
        data: {
          title: "Reusable section", status: "draft",
          meta: { _elementor_edit_mode: "builder", _elementor_template_type: "section", _elementor_data: "[]", _elementor_page_settings: {} }
        }
      },
      notes: [
        "REST availability and document types depend on site configuration. The inspected endpoint requires manage_options and document edit permission; HTML sanitization depends on unfiltered_html.",
        "categories is unsupported. content/excerpt do not carry the element tree. force=true permanently deletes; otherwise deletion uses trash.",
        "Generic resource writes do not validate elements, synchronize type taxonomies or refresh Elementor/Pro caches. Elementor push verifies writes and refreshes Elementor caches; Pro display-cache behavior is unverified.",
        "Omitted meta keys remain unchanged; page_settings and conditions replace whole values. Media, template and global-style references are site-specific.",
        "Popup trigger/timing and theme subtype/location meta are not guaranteed REST-writable. Version and cache fields are Elementor-managed.",
        "Changing a kit does not activate it."
      ]
    },
    product: {
      name: "product",
      title: "Jelly Catalog product",
      description: "Jelly Catalog products with media, attributes and site-defined meta.",
      remoteSchemaPath: "wp-json/wp/v2/product",
      mcpTools: ["wp_api_route", "wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_seo_link_query", "wp_seo_link_replace", "wp_seo_query", "wp_seo_update"],
      writeShape: {
        target: "{type:\"post\",resource:\"products\"}",
        id: "required positive integer for update/get/delete; omit for create",
        jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
        data: {
          ...contentData,
          categories: "positive integer[]; mapped to REST product_cat; [] clears assignments",
          meta: {
            custom_layout_enabled: "string enum 0 or 1; enables the custom layout when set to 1",
            custom_layout_html: "string; custom layout HTML sanitized with WordPress safe post HTML rules; empty string clears it",
            custom_layout_css: "string; multiline custom layout CSS with HTML tags removed; empty string clears it",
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
    category: {
      name: "category",
      title: "WordPress post category",
      description: "Native hierarchical category assigned to WordPress posts.",
      remoteSchemaPath: "wp-json/wp/v2/categories",
      mcpTools: ["wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_seo_query", "wp_seo_update"],
      writeShape: createTaxonomyWriteShape("categories"),
      responseShape: taxonomyResponse,
      example: { target: { type: "taxonomy", resource: "categories" }, data: { name: "Guides", slug: "guides", parent: 0 } },
      notes: [
        "Deletion requires force=true; meta must be registered for this taxonomy."
      ]
    },
    "product-category": {
      name: "product-category",
      title: "Jelly Catalog product category (product_cat)",
      description: "Jelly Catalog product_cat taxonomy with marketing, media and layout meta.",
      remoteSchemaPath: "wp-json/wp/v2/product_cat",
      mcpTools: ["wp_api_route", "wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_seo_query", "wp_seo_update"],
      writeShape: {
        ...createTaxonomyWriteShape("product-categories"),
        data: {
          name: "string; required when creating a term",
          slug: "string",
          description: "string",
          parent: "non-negative integer; 0 removes the parent",
          metaFile: "string; local JSON file containing the complete term meta object",
          meta: {
            custom_layout_enabled: "string enum 0 or 1; enables the custom layout when set to 1",
            custom_layout_html: "string; custom layout HTML sanitized with WordPress safe post HTML rules; empty string clears it",
            custom_layout_css: "string; multiline custom layout CSS with HTML tags removed; empty string clears it",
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
    },
    settings: {
      /** 设置模式的固定标识。 */
      name: "settings",
      /** 模式展示标题。 */
      title: "WordPress site settings",
      /** 原生设置接口支持的操作范围。 */
      description: "Read and partially update settings exposed by /wp/v2/settings.",
      /** 用于查询目标站点实时字段的路径。 */
      remoteSchemaPath: "/wp/v2/settings",
      /** 对应的设置工具。 */
      mcpTools: ["wp_settings_query", "wp_settings_update"],
      /** 更新时使用原生字段名称，仅提交需要修改的字段。 */
      writeShape: { data: "required non-empty object; native REST setting names such as title, description, timezone, posts_per_page, show_on_front, page_on_front, site_logo, site_icon; plugin fields are accepted" },
      /** 返回 WordPress 实际响应，不从输入合成结果。 */
      responseShape: { "[setting]": "value returned by WordPress; available fields and types depend on the site's REST schema" },
      /** 修改站点标题与每页数量的示例。 */
      example: { client: "example", data: { title: "My site", posts_per_page: 10 } },
      /** 权限、字段暴露和更新语义约束。 */
      notes: [
        "Requires settings-management permission. Only REST-exposed settings are supported.",
        "Omitted settings remain unchanged; WordPress validates and sanitizes submitted values."
      ]
    },
    menu: {
      name: "menu",
      title: "WordPress classic navigation menu",
      description: "Classic WordPress navigation menus, active-theme locations, and ordered hierarchical menu items.",
      remoteSchemaPath: "wp-json/wp/v2/menus",
      mcpTools: ["wp_menu_query", "wp_menu_create", "wp_menu_update", "wp_menu_delete"],
      writeShape: {
        item: "boolean; true operates on menu items, false or omitted operates on menus",
        jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
        menu: {
          data: {
            name: "string; required when creating",
            slug: "string",
            description: "string",
            locations: "string[]; replaces this menu's complete theme-location assignment; [] clears assignments",
            autoAdd: "boolean; automatically add new top-level pages"
          }
        },
        menuItem: {
          data: {
            menuId: "positive integer; required when creating; updating moves the item to another menu",
            title: "string; required for custom items",
            type: "custom | post_type | taxonomy | post_type_archive; defaults to custom",
            url: "string; required for custom items",
            object: "string; required for non-custom items, for example page, product, category, or product_cat",
            objectId: "positive integer; required for post_type and taxonomy items",
            parent: "non-negative integer; parent menu item ID, 0 makes the item top-level",
            menuOrder: "positive integer; one-based position",
            target: "empty string or _blank",
            classes: "string[]; [] clears classes",
            xfn: "string[]; [] clears XFN values",
            description: "string",
            attrTitle: "string",
            status: "publish | draft",
            meta: "object; registered menu-item REST meta"
          }
        }
      },
      responseShape: {
        menu: "{id,name,locations:string[]}",
        locations: "object keyed by active-theme location name; each value contains name, description, and assigned menu ID",
        items: "complete ordered tree of {id,title:string,url,children}; non-published items also include status"
      },
      example: {
        createMenu: { data: { name: "Primary navigation", locations: ["primary"] } },
        createCustomItem: { item: true, data: { menuId: 12, title: "Contact", type: "custom", url: "https://example.com/contact/", menuOrder: 1 } },
        createProductCategoryItem: { item: true, data: { menuId: 12, title: "Pumps", type: "taxonomy", object: "product_cat", objectId: 8, parent: 0 } }
      },
      notes: [
        "list paginates menus; each tree is complete. get returns one complete tree. detail=full retains the compact tree.",
        "Sibling order is array order; node IDs identify menu items. includeLocations=true adds theme locations to list.",
        "locations replaces all assignments; omission preserves them. Menus require force=true for deletion; items support trash."
      ]
    },
    media: {
      name: "media",
      title: "WordPress media attachment",
      description: "WordPress attachments and local file uploads.",
      remoteSchemaPath: "wp-json/wp/v2/media",
      mcpTools: ["wp_media_query", "wp_media_upload", "wp_media_update", "wp_media_delete", "wp_api_route"],
      writeShape: {
        filePath: "required string; local media path; JPEG/PNG are optimized as WebP when possible",
        post: "optional non-negative safe integer for upload and each batch item; parent post ID in initial upload, 0 leaves unattached",
        mediaId: "positive attachment ID for query get, single update, or single delete",
        mediaIds: "wp_media_delete batch mode: 1-100 unique positive attachment IDs",
        items: "wp_media_upload: 1-100 upload objects; wp_media_update: 1-100 {mediaId,data} objects",
        data: "wp_media_update single mode: non-empty object with title, altText, caption, description, slug, post; empty strings clear text; post=0 detaches parent",
        force: "wp_media_delete: required literal true; permanently deletes attachment and files",
        title: "string",
        altText: "string; mapped to REST alt_text; empty string clears it when updating",
        caption: "string",
        description: "string"
      },
      responseShape: {
        id: "integer; reuse this attachment ID in featuredMedia and Jelly Catalog media meta",
        date: "string",
        slug: "string",
        status: "string",
        type: "literal attachment",
        link: "string; attachment page URL",
        title: "{raw?:string,rendered:string}",
        caption: "{raw?:string,rendered:string}",
        alt_text: "string",
        media_type: "string",
        mime_type: "string",
        media_details: "object; dimensions, sizes, and file metadata",
        source_url: "string; uploaded file URL",
      },
      example: { filePath: "C:/content/product.jpg", title: "Product front view", altText: "Product front view" },
      notes: [
        "JPEG/PNG up to 32 MiB may be optimized to WebP; other files and failed optimizations retain the original.",
        "WordPress controls allowed types and sizes. Unknown extensions use application/octet-stream."
      ]
    },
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
    },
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
    },
    "elementor-page": {
      name: "elementor-page",
      title: "Elementor content",
      description: "Transfer Elementor pages and library templates through local JSON files.",
      remoteSchemaPath: "wp-json/wp/v2/pages or wp-json/wp/v2/elementor_library",
      mcpTools: ["wp_elementor_create", "wp_elementor_kit_query", "wp_elementor_pull", "wp_elementor_push"],
      writeShape: {
        /** 创建空的已启用 Elementor 的页面或库文档，库文档必须指定用途。 */
        create: "title, optional postType, templateType (required for library), status (default draft), conditions",
        /** 导出参数。 */
        pull: "postId, optional postType, format:template|data, filename",
        /** 上传时必须明确指定站点目标。 */
        push: "file, postId, optional postType, templateType, conditions; JSON type is not used to configure the target"
      },
      responseShape: {
        /** 已创建文档及其初始化验证状态，失败时保留已知 ID。 */
        create: "post_id, post_type, template_type, created, ready, stage, log_file",
        /** 活动 Kit 的完整设置。 */
        kitQuery: "kit_id and settings",
        /** 导出文件摘要。 */
        pull: "pulled, file, bytes, sha256, format, template_type, conditions, log_file and target details",
        /** 已验证保存结果及输入文件摘要。 */
        push: "pushed, file, bytes, sha256, match, cache_refreshed, stage, recovery, log_file"
      },
      example: {
        /** 导出完整模板。 */
        pull: { postId: 20, format: "template", filename: "page-20.json" },
        /** 上传模板或元素数组。 */
        push: { postId: 20, file: "page-20.json" }
      },
      notes: [
        "Template: {title,type,version:0.4,page_settings,content}; version is the string 0.4. Data: decoded element array.",
        "JSON files reside directly in .agents/elementor-page when .agents exists, otherwise elementor-page, under WP_API_PROJECT_DIR. Receipts reside in elementor-log. Pull never overwrites files.",
        "Push requires an Elementor-enabled target and REST-exposed meta. It replaces content without a revision precondition; templates also replace title/page settings. Input files remain unchanged.",
        "templateType and conditions control the target independently of JSON type. Empty conditions clear them; omission preserves them. Pro display-cache behavior is unverified.",
        "Push verifies writes and refreshes caches after changes; unchanged data skips both. stage/recovery describe partial or unknown outcomes. Pull preserves unknown types; push accepts classic/e-* Atomic shapes without widget-registry validation.",
        "Default file limit: 10 MiB (WP_API_MAX_ELEMENTOR_DATA_BYTES)."
      ]
    }
  };
}

/** 缓存不会随运行时状态变化的本地模式目录。 */
const SCHEMA_CATALOG = createSchemaCatalog();

/** 判断字符串是否是受支持的本地模式名称。 */
function isWpSchemaName(value: string): value is WpSchemaName {
  return (WP_SCHEMA_NAMES as readonly string[]).includes(value);
}

/** 判断字符串是否是受支持的模式片段名称。 */
function isWpSchemaSection(value: string): value is WpSchemaSection {
  return (WP_SCHEMA_SECTIONS as readonly string[]).includes(value);
}

/** 查询本地模式目录；默认只返回概览，并允许按需获取写入、响应、示例或完整定义。 */
export function queryWpSchema(
  input: SchemaQueryInput = {}
): SchemaDefinition | SchemaOverview | SchemaSectionResult | { schemas: SchemaSummary[] } {
  if (input.schema === undefined) {
    if (input.section !== undefined) {
      throw new TypeError("section requires a schema name.");
    }
    return {
      schemas: WP_SCHEMA_NAMES.map((name) => input.detail === "full" ? SCHEMA_CATALOG[name] : ({
        name,
        title: SCHEMA_CATALOG[name].title,
        remoteSchemaPath: SCHEMA_CATALOG[name].remoteSchemaPath
      }))
    };
  }
  if (typeof input.schema !== "string" || !isWpSchemaName(input.schema)) {
    throw new Error(`Unknown schema: ${String(input.schema)}. Supported schemas: ${WP_SCHEMA_NAMES.join(", ")}.`);
  }
  if (input.section !== undefined && (typeof input.section !== "string" || !isWpSchemaSection(input.section))) {
    throw new TypeError(`Unknown schema section: ${String(input.section)}. Supported sections: ${WP_SCHEMA_SECTIONS.join(", ")}.`);
  }

  const definition = SCHEMA_CATALOG[input.schema];
  const section = input.section ?? input.detail ?? "overview";
  if (section === "full") {
    return definition;
  }
  if (section === "overview") {
    return {
      name: definition.name,
      title: definition.title,
      description: definition.description,
      remoteSchemaPath: definition.remoteSchemaPath
    };
  }

  const values = {
    write: definition.writeShape,
    response: definition.responseShape,
    example: definition.example
  } satisfies Record<Exclude<WpSchemaSection, "overview" | "full">, Record<string, unknown>>;
  return {
    name: definition.name,
    section,
    value: values[section]
  };
}
/** 提供本地维护的 WordPress 与 Jelly 业务模式目录。 */
