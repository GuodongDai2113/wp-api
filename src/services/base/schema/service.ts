import { registrationOwner, isDefinitionEnabled } from "../extension-scope.js";
import { isScopedToolEnabled } from "./tool-scope.js";

/** 各模式所属拓展，原生模式没有拓展归属。 */
const schemaOwners = new Map<string, string | undefined>();
/** 各模式 Hook 所属拓展。 */
const hookOwners = new Map<string, string | undefined>();

/** 原生 WordPress 模式名称；拓展可通过注册接口添加模式。 */
export const WP_SCHEMA_NAMES: [string, ...string[]] = ["post", "page", "category", "tag", "menu", "settings", "media"];

/** 可通过本地模式目录查询的模式名称联合类型。 */
export type WpSchemaName = (typeof WP_SCHEMA_NAMES)[number];

/** 本地模式定义可按需返回的片段名称。 */
export const WP_SCHEMA_SECTIONS = ["write", "response", "example"] as const;

/** 本地模式定义片段名称联合类型。 */
export type WpSchemaSection = (typeof WP_SCHEMA_SECTIONS)[number];

/** 本地模式目录工具接收的输入。 */
export interface SchemaQueryInput {
  /** 概览返回说明，完整模式在未指定片段时返回完整定义。 */
  detail?: "overview" | "full";
  /** 要查询的模式名称；省略时返回全部可用模式摘要。 */
  schema?: string;
  /** 指定模式片段；省略时由 detail 控制返回范围。 */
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
  /** 可传给 `wp_route_query` 的 wp-json/ 开头路径；纯本地模式可以为空。 */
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
  section: WpSchemaSection;
  /** 片段对应的字段模式或调用示例。 */
  value: Record<string, unknown>;
}

/** 构造 WordPress 内容资源共用的响应字段定义。 */
export function createContentResponseShape(): Record<string, unknown> {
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
    meta: "object; fields registered by WordPress and active plugins",
  };
}

/** 构造内容资源共用的 MCP data 字段定义。 */
export function createContentDataShape(): Record<string, unknown> {
  return {
    title: "string",
    slug: "string",
    status: "string",
    /** 使用站点时区指定发布时间。 */
    date: "ISO date-time in site time; omit dateGmt",
    /** 使用 UTC 指定发布时间。 */
    dateGmt: "UTC ISO date-time; omit date",
    excerpt: "string",
    content: "string; inline content takes precedence over contentFile",
    contentFile: "string; local readable file path",
    gutenberg: "boolean; convert resolved HTML to Gutenberg block markup",
    featuredMedia: "non-negative integer; 0 clears the featured image",
    meta: "object; only fields registered with show_in_rest are writable; do not combine with metaFile",
    metaFile: "string; local JSON meta object; mutually exclusive with meta",
  };
}

/** 构造 WordPress taxonomy 资源共用的响应字段定义。 */
export function createTaxonomyResponseShape(hierarchical = true): Record<string, unknown> {
  return {
    id: "integer; term ID",
    count: "integer; assigned resource count",
    description: "string",
    link: "string; public archive URL",
    name: "string",
    slug: "string",
    taxonomy: "string",
    ...(hierarchical ? { parent: "integer; present for hierarchical taxonomies" } : {}),
    meta: "object; registered term meta fields",
  };
}

/** 文章、分类项及菜单共用的批量参数说明。 */
const batchWriteFields = {
  /** 批量删除无需文件，统一更新需同时提供业务数据。 */
  ids: "1-100 unique positive IDs instead of id; delete or update with shared data",
  /** 差异化写入时每条记录独立提供业务数据。 */
  items: "1-100 entries instead of top-level id/ids/data; create [{data,id?}] (source ID), update [{id,data}]",
  /** 文件模式沿用内联条目结构，批量数据禁止引用本地文件。 */
  jsonFile: "JSON array instead of items; all batches exclude contentFile and metaFile",
};

/** 构造分类法 的 MCP 写入模式定义。 */
export function createTaxonomyWriteShape(resource: string, hierarchical = true): Record<string, unknown> {
  return {
    taxonomy: resource,
    id: "positive ID for single update/get/delete; omit for create",
    /** 写入操作必须显式指定，整批使用相同操作。 */
    operation: "upsert only: create or update",
    ...batchWriteFields,
    data: {
      name: "string; required when creating a term",
      slug: "string",
      description: "string",
      ...(hierarchical ? { parent: "non-negative integer; 0 removes the parent" } : {}),
      meta: "object; only registered REST term meta fields are writable; do not combine with metaFile",
      metaFile: "string; local JSON file containing the complete term meta object",
    },
  };
}

/** 返回完整的本地模式定义表。 */
function createSchemaDefinitions(): Record<WpSchemaName, SchemaDefinition> {
  const contentResponse = createContentResponseShape();
  const contentData = createContentDataShape();
  const taxonomyResponse = createTaxonomyResponseShape();

  return {
    post: {
      name: "post",
      title: "WordPress post",
      description: "WordPress posts with categories and registered meta.",
      remoteSchemaPath: "wp-json/wp/v2/posts",
      mcpTools: ["wp_post_query", "wp_post_upsert", "wp_post_delete"],
      writeShape: {
        postType: "post",
        id: "positive ID for single update/get/delete; omit for create",
        /** 写入操作必须显式指定，整批使用相同操作。 */
        operation: "upsert only: create or update",
        ...batchWriteFields,
        data: {
          ...contentData,
          /** 关联标签编号。 */
          tags: "positive integer[]; [] clears tags",
          categories: "positive integer[]; [] clears all post categories",
          /** 使用原生分类法标识映射已注册的文章关联。 */
          taxonomies: "Map category or post_tag to replacement IDs. [] clears. Do not repeat categories or tags.",
        },
      },
      responseShape: {
        ...contentResponse,
        categories: "integer[]; post category term IDs",
        tags: "integer[]; native post tag IDs",
      },
      example: {
        /** 新建示例资源。 */
        operation: "create",
        postType: "post",
        data: {
          title: "Article title",
          status: "draft",
          content: "<p>Article body</p>",
          gutenberg: true,
          featuredMedia: 42,
          categories: [3],
        },
      },
      notes: ["Raw title/content/excerpt require context=edit and edit permission. Plugin fields vary by site."],
    },
    page: {
      name: "page",
      title: "WordPress page",
      description: "WordPress pages with registered REST meta.",
      remoteSchemaPath: "wp-json/wp/v2/pages",
      mcpTools: ["wp_post_query", "wp_post_upsert", "wp_post_delete"],
      writeShape: {
        postType: "page",
        id: "positive ID for single update/get/delete; omit for create",
        /** 写入操作必须显式指定，整批使用相同操作。 */
        operation: "upsert only: create or update",
        ...batchWriteFields,
        data: {
          ...contentData,
          /** 父页面编号。 */
          parent: "non-negative integer; 0 clears the parent",
          /** 页面排序。 */
          menuOrder: "integer; page order",
        },
      },
      responseShape: {
        ...contentResponse,
        parent: "integer; parent page ID",
        menu_order: "integer",
        template: "string; page template filename",
      },
      example: {
        /** 新建示例资源。 */
        operation: "create",
        postType: "page",
        data: {
          title: "Landing page",
          status: "draft",
          content: "<h1>Landing page</h1>",
          featuredMedia: 42,
        },
      },
      notes: ["Resource writes support the listed fields; template and author are not exposed as write parameters."],
    },
    category: {
      name: "category",
      title: "WordPress post category",
      description: "Native hierarchical category assigned to WordPress posts.",
      remoteSchemaPath: "wp-json/wp/v2/categories",
      mcpTools: ["wp_term_query", "wp_term_upsert", "wp_term_delete"],
      writeShape: createTaxonomyWriteShape("category"),
      responseShape: taxonomyResponse,
      example: {
        /** 新建示例资源。 */
        operation: "create",
        taxonomy: "category",
        data: { name: "Guides", slug: "guides", parent: 0 },
      },
      notes: ["Deletion is permanent; meta must be registered for this taxonomy."],
    },
    /** 原生文章标签不支持父级。 */
    tag: {
      /** 本地模式标识。 */
      name: "tag",
      /** 模式标题。 */
      title: "WordPress post tag",
      /** 标签用途。 */
      description: "Non-hierarchical tags assigned to posts.",
      /** 原生标签路由。 */
      remoteSchemaPath: "wp-json/wp/v2/tags",
      /** 操作标签的工具。 */
      mcpTools: ["wp_term_query", "wp_term_upsert", "wp_term_delete"],
      /** 标签可写字段。 */
      writeShape: createTaxonomyWriteShape("post_tag", false),
      /** 标签可读字段。 */
      responseShape: createTaxonomyResponseShape(false),
      /** 创建标签的参考输入。 */
      example: {
        /** 创建分类项。 */ operation: "create",
        taxonomy: "post_tag",
        data: { name: "Guides", slug: "guides" },
      },
      /** 标签删除限制。 */
      notes: ["Deletion is permanent."],
    },
    settings: {
      name: "settings",
      title: "WordPress site settings",
      description: "Read and partially update settings exposed by /wp/v2/settings.",
      remoteSchemaPath: "wp-json/wp/v2/settings",
      mcpTools: ["wp_settings_query", "wp_settings_update"],
      writeShape: {
        data: "required non-empty object; native REST setting names such as title, description, timezone, posts_per_page, show_on_front, page_on_front, site_logo, site_icon; plugin fields are accepted",
      },
      responseShape: {
        "[setting]": "value returned by WordPress; available fields and types depend on the site's REST schema",
      },
      example: { client: "example", data: { title: "My site", posts_per_page: 10 } },
      notes: [
        "Requires settings-management permission. Only REST-exposed settings are supported.",
        "Omitted settings remain unchanged; WordPress validates and sanitizes submitted values.",
      ],
    },
    menu: {
      name: "menu",
      title: "WordPress classic navigation menu",
      description: "Classic WordPress navigation menus, active-theme locations, and ordered hierarchical menu items.",
      remoteSchemaPath: "wp-json/wp/v2/menus",
      mcpTools: ["wp_menu_query", "wp_menu_upsert", "wp_menu_delete"],
      writeShape: {
        /** 菜单和菜单项共用单条更新的目标编号。 */
        id: "required for single update; omit for create",
        /** 写入目标与菜单项的链接打开方式相互独立。 */
        target: "required: menu or item",
        /** 写入操作必须显式指定，整批使用相同操作。 */
        operation: "upsert only: create or update",
        ...batchWriteFields,
        menu: {
          data: {
            name: "string; required when creating",
            slug: "string",
            description: "string",
            locations: "string[]; replaces this menu's complete theme-location assignment; [] clears assignments",
            autoAdd: "boolean; automatically add new top-level pages",
          },
        },
        menuItem: {
          data: {
            menuId: "positive integer; required when creating; updating moves the item to another menu",
            title: "string; required for custom items",
            type: "custom | post_type | taxonomy | post_type_archive; defaults to custom",
            url: "string; required for custom items",
            object: "string; required for non-custom items, for example page, post, or category",
            objectId: "positive integer; required for post_type and taxonomy items",
            parent: "non-negative integer; parent menu item ID, 0 makes the item top-level",
            menuOrder: "positive integer; one-based position",
            target: "empty string or _blank",
            classes: "string[]; [] clears classes",
            xfn: "string[]; [] clears XFN values",
            description: "string",
            attrTitle: "string",
            status: "publish | draft",
            meta: "object; registered menu-item REST meta",
          },
        },
      },
      responseShape: {
        /** 菜单目录无嵌套树。 */
        menus: "list: array of {id,name,locations}",
        /** 单个菜单项使用原生字段名。 */
        item: "item returns the REST object directly, including menus, parent and menu_order",
        menu: "{id,name,locations:string[]}",
        locations:
          "object keyed by active-theme location name; each value contains name, description, and assigned menu ID",
        items: "complete ordered tree of {id,title:string,url,children}; non-published items also include status",
      },
      example: {
        createMenu: {
          /** 选择菜单本身。 */
          target: "menu",
          /** 创建菜单。 */ operation: "create",
          data: { name: "Primary navigation", locations: ["primary"] },
        },
        createCustomItem: {
          /** 创建菜单项。 */
          operation: "create",
          /** 操作单个菜单项。 */
          target: "item",
          data: { menuId: 12, title: "Contact", type: "custom", url: "https://example.com/contact/", menuOrder: 1 },
        },
        createCategoryItem: {
          /** 创建菜单项。 */
          operation: "create",
          /** 操作单个菜单项。 */
          target: "item",
          data: { menuId: 12, title: "Pumps", type: "taxonomy", object: "category", objectId: 8, parent: 0 },
        },
      },
      notes: [
        "list returns a paged directory. get returns a tree including drafts. item reads one link by ID, full includes native fields. locations reads theme assignments.",
        "Sibling order is array order; node IDs identify menu items. includeLocations=true adds theme locations to list.",
        "locations replaces this menu’s assignments. Do not assign one location twice per batch. Deletion is permanent for both targets.",
      ],
    },
    media: {
      name: "media",
      title: "WordPress media attachment",
      description: "WordPress attachments and local file uploads.",
      remoteSchemaPath: "wp-json/wp/v2/media",
      mcpTools: ["wp_media_query", "wp_media_upload", "wp_media_update", "wp_media_delete", "wp_route_query"],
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
        description: "string",
      },
      responseShape: {
        id: "integer; reuse this attachment ID in featuredMedia or registered attachment fields",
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
      example: { filePath: "C:/content/image.jpg", title: "Uploaded image", altText: "Uploaded image" },
      notes: [
        "JPEG/PNG up to 32 MiB may be optimized to WebP; other files and failed optimizations retain the original.",
        "WordPress controls allowed types and sizes. Unknown extensions use application/octet-stream.",
      ],
    },
  };
}

/** 缓存不会随运行时状态变化的本地模式目录。 */
const SCHEMA_DEFINITIONS = createSchemaDefinitions();

/** 按唯一标识保存模式转换 Hook；重复注册同一标识时替换，避免重复叠加。 */
const schemaHooks = new Map<string, (definition: SchemaDefinition) => SchemaDefinition>();

/** 注册模式查询 Hook，返回的移除函数只撤销本次注册。 */
export function registerSchemaHook(id: string, hook: (definition: SchemaDefinition) => SchemaDefinition): () => void {
  if (!id.trim()) throw new TypeError("Schema hook id must not be blank.");
  schemaHooks.set(id, hook);
  hookOwners.set(id, registrationOwner() ?? hookOwners.get(id));
  return () => {
    if (schemaHooks.get(id) === hook) schemaHooks.delete(id);
  };
}

/** 从原始定义创建独立快照并顺序运行 Hook，防止查询污染基础模式或其他查询。 */
function resolveSchema(name: string): SchemaDefinition {
  let definition = structuredClone(SCHEMA_DEFINITIONS[name]);
  for (const [id, hook] of schemaHooks) {
    if (!isDefinitionEnabled(hookOwners.get(id))) continue;
    definition = hook(definition);
    if (definition.name !== name) throw new Error("Schema hooks cannot change the schema name.");
  }
  definition.mcpTools = definition.mcpTools.filter(isScopedToolEnabled);
  return definition;
}

/** 返回当前实例启用的模式名称，供 MCP 参数和目录查询共用。 */
export function getSchemaNames(): [string, ...string[]] {
  return WP_SCHEMA_NAMES.filter((name) => isDefinitionEnabled(schemaOwners.get(name))) as [string, ...string[]];
}

/** 判断字符串是否是受支持的本地模式名称。 */
function isWpSchemaName(value: string): value is WpSchemaName {
  return getSchemaNames().includes(value);
}

/** 判断字符串是否是受支持的模式片段名称。 */
function isWpSchemaSection(value: string): value is WpSchemaSection {
  return (WP_SCHEMA_SECTIONS as readonly string[]).includes(value);
}

/** 查询本地模式目录；默认只返回概览，并允许按需获取写入、响应、示例或完整定义。 */
export function queryWpSchema(
  input: SchemaQueryInput = {},
): SchemaDefinition | SchemaOverview | SchemaSectionResult | { schemas: SchemaSummary[] } {
  if (input.detail !== undefined && input.detail !== "overview" && input.detail !== "full") {
    throw new TypeError("detail must be overview or full.");
  }
  if (input.schema === undefined) {
    if (input.section !== undefined) {
      throw new TypeError("section requires a schema name.");
    }
    return {
      schemas: getSchemaNames().map((name) => {
        const definition = resolveSchema(name);
        return input.detail === "full"
          ? definition
          : {
              name,
              title: definition.title,
              remoteSchemaPath: definition.remoteSchemaPath,
            };
      }),
    };
  }
  if (typeof input.schema !== "string" || !isWpSchemaName(input.schema)) {
    throw new Error(`Unknown schema: ${String(input.schema)}. Supported schemas: ${getSchemaNames().join(", ")}.`);
  }
  if (input.section !== undefined && (typeof input.section !== "string" || !isWpSchemaSection(input.section))) {
    throw new TypeError(
      `Unknown schema section: ${String(input.section)}. Supported sections: ${WP_SCHEMA_SECTIONS.join(", ")}.`,
    );
  }

  const definition = resolveSchema(input.schema);
  const section = input.section;
  if (section === undefined) {
    if (input.detail === "full") return definition;
    return {
      name: definition.name,
      title: definition.title,
      description: definition.description,
      remoteSchemaPath: definition.remoteSchemaPath,
    };
  }

  const values = {
    write: definition.writeShape,
    response: definition.responseShape,
    example: definition.example,
  } satisfies Record<WpSchemaSection, Record<string, unknown>>;
  return {
    name: definition.name,
    section,
    value: values[section],
  };
}
/** 提供原生 WordPress 模式目录及通用注册、转换机制。 */

/** 注入拓展维护的本地模式，基础目录只内置原生 WordPress 定义。 */
export function registerSchemas(definitions: Record<string, SchemaDefinition>): void {
  for (const [name, definition] of Object.entries(definitions)) {
    if (!name.trim() || definition.name !== name) throw new TypeError(`Invalid schema registration: ${name}`);
    if (Object.hasOwn(SCHEMA_DEFINITIONS, name)) throw new Error(`Schema already registered: ${name}`);
  }
  for (const [name, definition] of Object.entries(definitions)) {
    WP_SCHEMA_NAMES.push(name);
    schemaOwners.set(name, registrationOwner());
    Object.defineProperty(SCHEMA_DEFINITIONS, name, { value: structuredClone(definition), enumerable: true });
  }
}
