import { measureToolCall } from "./diagnostics.js";
import { toToolResult } from "./result-presenter.js";
import { getResultStore } from "../features/results/storage/store.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { executeWpApiTool, type WpApiToolContext, type WpApiToolInput, type WpApiToolName } from "./router.js";
import { normalizeRestApiDomain } from "../features/rest-api/service.js";
import { WP_STRUCTURE_NAMES, WP_STRUCTURE_SECTIONS } from "../features/structure-catalog/service.js";
import { WP_API_SERVER_INSTRUCTIONS } from "./instructions.js";
import { isToolEnabled, validateToolGroups } from "./groups.js";
import { toolError } from "./support/tool-error.js";
import { getMetadataCache } from "../features/rest-api/cache/metadata-cache.js";

/** 判断站点地址是否是适合作为 WordPress 根地址的 HTTP(S) URL。 */
function isSafeSiteUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:")
      && url.username === ""
      && url.password === ""
      && url.search === ""
      && url.hash === "";
  } catch {
    return false;
  }
}

/** 判断 MCP 分页大小是否符合 WordPress REST 的单页上限。 */
function isValidPerPage(value: number): boolean {
  return value >= 1 && value <= 100;
}

/** WordPress 站点根地址的 MCP 校验 schema。 */
const siteUrlSchema = z.string().url().refine(
  isSafeSiteUrl,
  "WordPress site URL must use HTTP or HTTPS and cannot contain credentials, a query, or a fragment."
);

/** `wp_api_route` 使用的裸域名 schema，固定由服务端拼接 HTTPS 和 REST 路径。 */
const restApiDomainSchema = z.string().refine(
  (value) => {
    try {
      normalizeRestApiDomain(value);
      return true;
    } catch {
      return false;
    }
  },
  "Domain must be a bare hostname such as example.com, without https://, a port, credentials, path, query, or fragment."
);

/** WordPress 原生 REST 资源名称的 MCP 校验 schema。 */
const resourceSchema = z.enum(["posts", "pages", "products", "categories", "product-categories"]);

/** WordPress post 类型资源名称 schema。 */
const postResourceSchema = z.enum(["posts", "pages", "products"]);

/** WordPress taxonomy 类型资源名称 schema。 */
const taxonomyResourceSchema = z.enum(["categories", "product-categories"]);

/** 使用 type 判别 post 与 taxonomy 的资源目标 schema。 */
const resourceTargetSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("post"),
    resource: postResourceSchema
  }).strict(),
  z.object({
    type: z.literal("taxonomy"),
    resource: taxonomyResourceSchema
  }).strict()
]);

/** MCP 工具统一返回结构的 schema。 */
const outputSchema = {
  result: z.unknown()
};

/** 所有 MCP 工具的副作用、幂等性和外部交互提示。 */
export const WP_API_TOOL_ANNOTATIONS = {
  /** 只读本会话签发的本地结果，不访问 WordPress。 */
  wp_result_read: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  wp_client_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  wp_structure_get: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  wp_api_route: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_resource_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_resource_create: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_resource_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_resource_delete: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  wp_menu_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_menu_create: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_menu_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_menu_delete: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  wp_seo_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_seo_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_seo_link_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_seo_link_replace: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  wp_media_upload: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_media_batch_import: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_media_category_list: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_media_category_get: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_media_category_create: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_media_category_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_media_category_delete: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_media_list: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_media_get: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_media_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_media_delete: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_media_alt_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_elementor_pull: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_elementor_inspect: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  wp_elementor_edit: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  wp_elementor_push: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_package_list: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_package_get: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_package_install: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_package_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_package_activate: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_package_deactivate: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_package_pack_theme: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  wp_package_pack_plugin: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  wp_inquiry_list: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_inquiry_get: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
} satisfies Record<WpApiToolName, ToolAnnotations>;

/** 不执行 trim 转换、但拒绝空字符串和纯空白字符串的 MCP schema。 */
const nonBlankStringSchema = z.string().min(1).refine(
  (value) => value.trim().length > 0,
  "Value must contain at least one non-whitespace character."
);

/** 所有需要连接 WordPress 站点的工具都支持的通用输入字段。 */
const globalInputShape = {
  client: nonBlankStringSchema.describe("Saved client name (required)."),
  siteUrl: siteUrlSchema.optional().describe("Optional same-origin site URL override.")
};

/** Post 类型资源 create/update 使用的输入字段。 */
const postResourceBodyShape = {
  title: z.string().optional().describe("Post, page, or product title."),
  slug: z.string().optional().describe("Resource slug."),
  status: z.string().optional().describe("Post, page, or product status."),
  excerpt: z.string().optional().describe("Post, page, or product excerpt."),
  content: z.string().optional().describe("Post, page, or product body content."),
  contentFile: z.string().optional().describe("Local content file path readable by the MCP server process."),
  // 是否在上传前把解析出的 HTML 正文转换为 Gutenberg 区块标记。
  gutenberg: z.boolean().optional().describe("Convert resolved HTML content to WordPress Gutenberg block markup before upload."),
  featuredMedia: z.number().int().nonnegative().optional().describe("Featured media attachment ID; use 0 to clear the current featured image."),
  categories: z.array(z.number().int().positive()).optional().describe("Category IDs. Maps to categories for posts and product_cat for products; use an empty array to clear assignments. Not supported by pages."),
  meta: z.record(z.unknown()).optional().describe("Registered REST meta: changed keys only; null deletes, arrays replace, omitted keys stay."),
  metaFile: nonBlankStringSchema.optional().describe("Local JSON file containing the complete registered WordPress REST meta object. Do not provide together with meta.")
};

/** Taxonomy 类型资源 create/update 使用的输入字段。 */
const taxonomyResourceBodyShape = {
  name: z.string().optional().describe("Taxonomy term name."),
  slug: z.string().optional().describe("Taxonomy term slug."),
  description: z.string().optional().describe("Taxonomy term description."),
  parent: z.number().int().nonnegative().optional().describe("Parent ID for hierarchical categories and product categories; use 0 to remove the parent. Not supported by product tags."),
  meta: z.record(z.unknown()).optional().describe("Registered term meta: changed keys only; null deletes, arrays replace, omitted keys stay."),
  metaFile: nonBlankStringSchema.optional().describe("Local JSON file containing the complete registered WordPress REST term meta object. Do not provide together with meta.")
};

/** 所有已知资源字段的严格 schema；字段是否适用于 target 由领域 handler 精确校验。 */
const resourceDataSchema = z.object({
  ...postResourceBodyShape,
  ...taxonomyResourceBodyShape
}).strict();

/** 菜单创建与更新共用的可写字段 schema。 */
const menuDataShape = {
  name: z.string().optional().describe("Menu name."),
  slug: z.string().optional().describe("Menu slug."),
  description: z.string().optional().describe("Menu description."),
  locations: z.array(nonBlankStringSchema).optional().describe("Theme menu location names. Updating replaces this menu's complete location assignment; use [] to unassign it from all locations."),
  autoAdd: z.boolean().optional().describe("Automatically add newly created top-level pages to this menu.")
};

/** 菜单项创建与更新共用的可写字段 schema。 */
const menuItemDataSchema = z.object({
  menuId: z.number().int().positive().optional().describe("Parent menu term ID. Required when creating; updating it moves the item to another menu."),
  title: z.string().optional().describe("Menu item title. Required for custom items."),
  type: z.enum(["custom", "post_type", "taxonomy", "post_type_archive"]).optional().describe("Source type; defaults to custom when creating."),
  url: z.string().optional().describe("Destination URL. Required for custom items."),
  object: nonBlankStringSchema.optional().describe("Source object type, such as page, post, product, category, or product_cat."),
  objectId: z.number().int().positive().optional().describe("Source post or term ID. Required for post_type and taxonomy items."),
  parent: z.number().int().nonnegative().optional().describe("Parent menu item ID; use 0 for a top-level item."),
  menuOrder: z.number().int().positive().optional().describe("One-based position within the menu."),
  target: z.enum(["", "_blank"]).optional().describe("Link target; use _blank for a new browsing context or an empty string for the current context."),
  classes: z.array(z.string()).optional().describe("CSS classes for the menu link; [] clears them."),
  xfn: z.array(z.string()).optional().describe("XFN relationship values; [] clears them."),
  description: z.string().optional().describe("Menu item description."),
  attrTitle: z.string().optional().describe("Link title attribute text."),
  status: z.enum(["publish", "draft"]).optional().describe("Menu item status."),
  meta: z.record(z.unknown()).optional().describe("Registered menu-item REST meta fields.")
}).strict();

/** Elementor settings 顶层更新操作 schema。 */
const elementorUpdateSettingsOperationSchema = z.object({
  op: z.literal("update_settings"),
  elementId: nonBlankStringSchema,
  settings: z.record(z.unknown()),
  removeSettings: z.array(nonBlankStringSchema).optional()
}).strict();

/** Elementor 完整元素替换操作 schema。 */
const elementorReplaceElementOperationSchema = z.object({
  op: z.literal("replace_element"),
  elementId: nonBlankStringSchema,
  element: z.record(z.unknown())
}).strict();

/** Elementor 子元素插入操作 schema。 */
const elementorInsertChildOperationSchema = z.object({
  op: z.literal("insert_child"),
  parentElementId: nonBlankStringSchema.optional(),
  index: z.number().int().nonnegative().optional(),
  element: z.record(z.unknown())
}).strict();

/** Elementor 元素删除操作 schema。 */
const elementorRemoveElementOperationSchema = z.object({
  op: z.literal("remove_element"),
  elementId: nonBlankStringSchema
}).strict();

/** Elementor 元素移动操作 schema。 */
const elementorMoveElementOperationSchema = z.object({
  op: z.literal("move_element"),
  elementId: nonBlankStringSchema,
  parentElementId: nonBlankStringSchema.optional(),
  index: z.number().int().nonnegative().optional()
}).strict();

/** Elementor 本地编辑支持的领域操作联合 schema。 */
const elementorEditOperationSchema = z.discriminatedUnion("op", [
  elementorUpdateSettingsOperationSchema,
  elementorReplaceElementOperationSchema,
  elementorInsertChildOperationSchema,
  elementorRemoveElementOperationSchema,
  elementorMoveElementOperationSchema
]);

/** 创建绑定具体工具名和上下文的 MCP 回调，并为紧凑查询启用单份结构化输出。 */
function createToolCallback(toolName: WpApiToolName, context: WpApiToolContext) {
  const structuredOnly = toolName === "wp_structure_get"
    || toolName === "wp_api_route";
  return async (input: WpApiToolInput) => measureToolCall(toolName, async () => {
    try { return await toToolResult(
    toolName,
    await executeWpApiTool(toolName, input, context),
    context,
    structuredOnly,
    typeof input.id === "number" ? input.id : undefined
    ); } catch (error) {
      const failure = toolError(error);
      return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(failure) }] };
    }
  });
}

/** 注册一个 Elementor MCP 工具。 */
function registerElementorTool(
  server: McpServer,
  context: WpApiToolContext,
  toolName: WpApiToolName,
  title: string,
  description: string,
  inputSchema: Record<string, z.ZodTypeAny>
): void {
  server.registerTool(
    toolName,
    {
      title,
      description,
      inputSchema,
      outputSchema,
      annotations: WP_API_TOOL_ANNOTATIONS[toolName]
    },
    createToolCallback(toolName, context)
  );
}

/** 在 MCP server 上注册 wp-api 的全部工具。 */
export function registerWpApiTools(server: McpServer, context: WpApiToolContext = {}): void {
  // 每次注册获得独立上下文，同一个外部配置对象不能导致两个服务器共享结果 ID。
  context = { ...context };
  validateToolGroups(context.toolGroups);
  getMetadataCache(context);
  if (context.outputMode !== undefined && !["legacy", "structured", "text"].includes(context.outputMode)) throw new TypeError("Invalid outputMode.");
  const originalServer = server;
  /** 本项目注册入口使用 Zod 字段映射，保留 SDK 回调及配置的静态类型。 */
  const registerTool = originalServer.registerTool<z.ZodRawShape, z.ZodRawShape>;
  // 只拦截注册入口，不改变原服务器方法绑定或已创建的协议实例。
  server = new Proxy(server, {
    /** 跳过未启用的领域注册；基础工具始终存在，完整配置完全兼容。 */
    get(target, property, receiver) {
      if (property !== "registerTool") return Reflect.get(target, property, receiver);
      /** 只过滤工具名称并调整文本模式输出契约，不改变回调输入或绑定。 */
      return (...[name, definition, callback]: Parameters<typeof registerTool>) => {
        if (isToolEnabled(name, context.toolGroups)) {
          return registerTool.call(originalServer, name, { ...definition, ...(context.outputMode === "text" ? { outputSchema: undefined } : {}) }, callback);
        }
        return undefined;
      };
    }
  });
  getResultStore(context);
  server.registerTool("wp_result_read", {
    title: "Read a stored result slice",
    description: "Read only a server-issued resultId. Objects default to field-name indexes; select fields or a JSON Pointer for values. Arrays return bounded slices with nextOffset; no paths accepted. Expired or unknown write results must be verified remotely, never blindly repeated.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_result_read,
    inputSchema: {
      /** 仅接受当前会话生成的 ID。 */
      resultId: z.string().uuid().describe("resultId from a stored tool response in this server session."),
      /** 精确 RFC 6901 指针，默认根节点。 */
      jsonPointer: z.string().max(512).optional().describe("RFC 6901 pointer, e.g. /items or /items/2/error. Default root."),
      /** 只读取选中的对象字段；数组时作用于每项。 */
      fields: z.array(nonBlankStringSchema).min(1).max(50).optional().describe("Object field paths; applied per array item. Omit to inspect object keys."),
      /** 当前数组或对象键列表的起点。 */
      offset: z.number().int().nonnegative().optional().describe("Zero-based array or key offset; default 0."),
      /** 请求上限仍受字节预算控制。 */
      limit: z.number().int().min(1).max(100).optional().describe("Maximum entries, default 20. Follow returned nextOffset; the byte budget may return fewer.")
    }, outputSchema
  }, createToolCallback("wp_result_read", context));
  server.registerTool(
    "wp_client_query",
    {
      title: "Query wp-api clients",
      description: "List every saved wp-api client's public name and site URL, or get one client by name. Credentials are never returned.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_client_query,
      inputSchema: {
        /** 选择全部列表或按名称读取单个客户端。 */
        operation: z.enum(["list", "get"]).describe("Query operation. list returns all clients; get returns one client by name."),
        name: nonBlankStringSchema.optional().describe("Required only for operation=get; not accepted by list.")
      },
      outputSchema
    },
    createToolCallback("wp_client_query", context)
  );

  server.registerTool(
    "wp_structure_get",
    {
      title: "Get WordPress data structure",
      description: "Read a small local usage guide for posts, pages, Jelly Catalog resources, media, SEO, and Elementor. Query the needed structure and section directly; use full only for compatibility or exhaustive inspection.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_structure_get,
      inputSchema: {
        structure: z.enum(WP_STRUCTURE_NAMES).optional().describe("Structure to inspect. Omit only when the available names are unknown."),
        section: z.enum(WP_STRUCTURE_SECTIONS).optional().describe("Smallest section needed: overview (default), write, response, example, or full.")
      },
      outputSchema
    },
    createToolCallback("wp_structure_get", context)
  );

  server.registerTool(
    "wp_api_route",
    {
      title: "Query public WordPress REST API metadata",
      description: "Discover public WordPress REST APIs without credentials. Default overview reveals no definitions. Use search to find routes, or query a known apiPath directly. Select arguments/fields to list names, then names + detail=full for required definitions. Follow the returned next hint.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_api_route,
      inputSchema: {
        domain: restApiDomainSchema.describe("Required bare domain only, for example example.com. The tool always requests https://{domain}/... and never uses saved WordPress credentials."),
        apiPath: nonBlankStringSchema.optional().describe("REST path beginning with wp-json, for example wp-json, wp-json/wp/v2/posts, or wp-json/jelly-form/v1/settings. Defaults to wp-json. The shorter wp/v2/posts form is also accepted."),
        search: nonBlankStringSchema.optional().describe("Case-insensitive route/namespace or selected argument/field name filter."),
        offset: z.number().int().nonnegative().optional().describe("Directory offset; default 0."),
        limit: z.number().int().min(1).max(100).optional().describe("Directory page size; default 20 (legacy root summary: 50)."),
        detail: z.enum(["overview", "summary", "full"]).optional().describe("Default overview: no definitions. Summary: legacy compact constraints. Full: exact selected definitions, or raw response without section."),
        /** 显式选择需要披露的目录，省略时只返回当前层级概览。 */
        section: z.enum(["routes", "arguments", "fields"]).optional().describe("routes: root directory; arguments/fields: specific apiPath directory. Omit for overview."),
        /** 按业务 HTTP 方法筛选参数，不改变读取元数据使用的 OPTIONS 方法。 */
        httpMethod: z.string().regex(/^[A-Za-z]+$/).optional().describe("Filter arguments by HTTP method, e.g. POST; not the metadata request method."),
        /** 精确选择顶层参数或字段，完整模式保留其所有嵌套约束。 */
        names: z.array(nonBlankStringSchema).min(1).max(100).optional().describe("Exact top-level argument/field names. Combine with detail=full to read their complete nested definitions."),
        /** 后台约束变化后可强制刷新公共元数据；缓存不包含任何认证信息。 */
        refresh: z.boolean().optional().describe("Bypass the public metadata cache after schema changes or constraint errors."),
        /** 单字段完整定义内部的嵌套路径，返回完整子树及祖先约束。 */
        propertyPath: z.array(nonBlankStringSchema).min(1).max(20).optional().describe("Nested property names inside one selected name; requires detail=full and fields/arguments. Array items are traversed automatically; ancestor constraints are preserved.")
      },
      outputSchema
    },
    createToolCallback("wp_api_route", context)
  );

  server.registerTool(
    "wp_resource_query",
    {
      title: "Query WordPress resources",
      description: "Count, list, or get one WordPress or Jelly Catalog resource. List mode can export every match to the same JSON object-array format accepted by batch update and create.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_resource_query,
      inputSchema: {
        ...globalInputShape,
        /** 选择计数、分页列表或按 ID 读取。 */
        operation: z.enum(["count", "list", "get"]).describe("Query operation. count returns totals, list returns one page, and get returns one resource by id."),
        target: resourceTargetSchema,
        search: z.string().optional().describe("Search text for count or list."),
        status: z.string().optional().describe("Resource status filter for count or list."),
        include: z.array(z.number().int().positive()).optional().describe("Optional resource ID whitelist for count or list."),
        id: z.number().int().positive().optional().describe("Required only for operation=get."),
        context: z.enum(["view", "edit"]).optional().describe("Get context. Use edit before updating content or dynamic meta; requires object edit permission."),
        page: z.number().int().positive().optional().describe("List page number."),
        perPage: z.number().int().refine(isValidPerPage, "Items per page must be between 1 and 100.").optional().describe("Count page-size basis or list page size, between 1 and 100."),
        outputFile: nonBlankStringSchema.optional().describe("List-only JSON output path. Exports [{id,data}] for direct reuse by batch update or create, independently of page and perPage."),
        /** 仅导出模式省略内联预览，避免重复读取第一页。 */
        exportOnly: z.boolean().optional().describe("List-only. Requires outputFile and skips the preview request."),
        overwrite: z.boolean().optional().describe("List-only. Atomically replace an existing outputFile after export succeeds.")
      },
      outputSchema
    },
    createToolCallback("wp_resource_query", context)
  );

  server.registerTool(
    "wp_resource_create",
    {
      title: "Create WordPress resource",
      description: "Create one resource from data or many resources from a JSON object-array file processed through WordPress batch/v1.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_resource_create,
      inputSchema: {
        ...globalInputShape,
        /** 默认返回有界回执；full 恢复完整实体。 */
        detail: z.enum(["summary", "full"]).optional().describe("Single create only. Default summary returns a bounded receipt; full returns the complete entity."),
        target: resourceTargetSchema,
        data: resourceDataSchema.optional().describe("Single-create JSON object matching target.type. Mutually exclusive with jsonFile."),
        jsonFile: nonBlankStringSchema.optional().describe("Batch JSON file containing an array of {data, id?} objects. Mutually exclusive with data.")
      },
      outputSchema
    },
    createToolCallback("wp_resource_create", context)
  );

  server.registerTool(
    "wp_resource_update",
    {
      title: "Update WordPress resource",
      description: "Update one resource from id and data or many resources from a JSON object-array file processed through WordPress batch/v1.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_resource_update,
      inputSchema: {
        ...globalInputShape,
        /** 默认返回有界回执；full 恢复完整实体。 */
        detail: z.enum(["summary", "full"]).optional().describe("Single update only. Default summary returns a bounded receipt; full returns the complete entity."),
        target: resourceTargetSchema,
        id: z.number().int().positive().optional().describe("Single-update resource ID. Must be provided with data."),
        data: resourceDataSchema.optional().describe("Single-update JSON object matching target.type. Must be provided with id."),
        jsonFile: nonBlankStringSchema.optional().describe("Batch JSON file containing an array of {id,data} objects. Mutually exclusive with id and data.")
      },
      outputSchema
    },
    createToolCallback("wp_resource_update", context)
  );

  server.registerTool(
    "wp_resource_delete",
    {
      title: "Delete WordPress resource",
      description: "Delete one resource by id or many resources from a JSON object-array file. Batch deletion uses WordPress batch/v1. Taxonomy terms require force=true because they are permanently deleted.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_resource_delete,
      inputSchema: {
        ...globalInputShape,
        /** 默认返回有界回执；full 恢复完整实体。 */
        detail: z.enum(["summary", "full"]).optional().describe("Single delete only. Default summary returns a bounded receipt; full returns the complete entity."),
        target: resourceTargetSchema,
        id: z.number().int().positive().optional().describe("Single-delete resource ID. Mutually exclusive with jsonFile."),
        jsonFile: nonBlankStringSchema.optional().describe("Batch JSON file containing an array of {id} objects. Mutually exclusive with id; duplicate IDs are rejected."),
        force: z.boolean().optional().describe("Force permanent deletion. Required for every taxonomy target because taxonomy terms do not support trash.")
      },
      outputSchema
    },
    createToolCallback("wp_resource_delete", context)
  );

  server.registerTool(
    "wp_menu_query",
    {
      title: "Query WordPress navigation menus",
      description: "List classic menus or get one menu with editable items. Use itemId in get mode to select one child item.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_menu_query,
      inputSchema: {
        ...globalInputShape,
        /** 选择菜单列表或单个菜单读取。 */
        operation: z.enum(["list", "get"]).describe("Query operation."),
        id: z.number().int().positive().optional().describe("Get-only menu term ID."),
        search: z.string().optional().describe("List-only menu-name search."),
        includeLocations: z.boolean().optional().describe("List-only. Default true."),
        includeItems: z.boolean().optional().describe("Get-only. False returns only the menu."),
        itemId: z.number().int().positive().optional().describe("Get-only menu item ID; membership is verified."),
        detail: z.enum(["summary", "full"]).optional().describe("Get-only item detail; default full."),
        allItems: z.boolean().optional().describe("Get-only. Aggregate all items when true."),
        page: z.number().int().positive().optional().describe("List page or get item page."),
        perPage: z.number().int().min(1).max(100).optional().describe("List menu count or get item count per page.")
      },
      outputSchema
    },
    createToolCallback("wp_menu_query", context)
  );

  server.registerTool(
    "wp_menu_create",
    {
      title: "Create WordPress navigation menu",
      description: "Create one menu or menu item from data, or batch create from a JSON object-array file. Set item=true for menu items.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_menu_create,
      inputSchema: {
        ...globalInputShape,
        item: z.boolean().optional().describe("True creates menu items; default false creates menus."),
        data: z.union([z.object(menuDataShape).strict(), menuItemDataSchema]).optional().describe("Single-create data matching item."),
        jsonFile: nonBlankStringSchema.optional().describe("Batch JSON file containing [{data,id?}]. Mutually exclusive with data.")
      },
      outputSchema
    },
    createToolCallback("wp_menu_create", context)
  );

  server.registerTool(
    "wp_menu_update",
    {
      title: "Update WordPress navigation menu",
      description: "Update one menu or menu item from id/data, or batch update from JSON. Set item=true for menu items.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_menu_update,
      inputSchema: {
        ...globalInputShape,
        item: z.boolean().optional().describe("True updates menu items; default false updates menus."),
        id: z.number().int().positive().optional().describe("Single-update ID."),
        data: z.union([z.object(menuDataShape).strict(), menuItemDataSchema]).optional().describe("Single-update data matching item."),
        jsonFile: nonBlankStringSchema.optional().describe("Batch JSON file containing [{id,data}]. Mutually exclusive with id/data.")
      },
      outputSchema
    },
    createToolCallback("wp_menu_update", context)
  );

  server.registerTool(
    "wp_menu_delete",
    {
      title: "Delete WordPress navigation menu",
      description: "Delete one menu or menu item by id, or batch delete from JSON. Set item=true for menu items; menus require force=true.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_menu_delete,
      inputSchema: {
        ...globalInputShape,
        item: z.boolean().optional().describe("True deletes menu items; default false deletes menus."),
        id: z.number().int().positive().optional().describe("Single-delete ID."),
        jsonFile: nonBlankStringSchema.optional().describe("Batch JSON file containing [{id}]. Mutually exclusive with id."),
        force: z.boolean().optional().describe("Required true for menus; optional permanent deletion for menu items.")
      },
      outputSchema
    },
    createToolCallback("wp_menu_delete", context)
  );

  server.registerTool(
    "wp_seo_query",
    {
      title: "Query Rank Math SEO fields",
      description: "List or get Rank Math REST meta. List mode can export the same JSON object-array format accepted by wp_seo_update.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_seo_query,
      inputSchema: {
        ...globalInputShape,
        /** 选择分页列表或按 ID 读取。 */
        operation: z.enum(["list", "get"]).describe("Query operation."),
        resource: resourceSchema,
        id: z.number().int().positive().optional().describe("Required only for operation=get."),
        search: z.string().optional().describe("List-only WordPress full-text search."),
        status: z.string().optional().describe("List-only resource status filter."),
        page: z.number().int().positive().optional().describe("List-only page number."),
        perPage: z.number().int().refine(isValidPerPage, "SEO items per page must be between 1 and 100.").optional().describe("List-only page size."),
        include: z.array(z.number().int().positive()).optional().describe("List-only resource ID whitelist."),
        outputFile: nonBlankStringSchema.optional().describe("List-only JSON output path containing [{id,title,description,focusKeyword}]."),
        exportOnly: z.boolean().optional().describe("List-only. Requires outputFile and skips the inline preview."),
        overwrite: z.boolean().optional().describe("List-only. Atomically replace an existing output file.")
      },
      outputSchema
    },
    createToolCallback("wp_seo_query", context)
  );

  server.registerTool(
    "wp_seo_update",
    {
      title: "Update Rank Math SEO fields",
      description: "Update one SEO record from inline fields or many records from a JSON object-array file.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_seo_update,
      inputSchema: {
        ...globalInputShape,
        resource: resourceSchema,
        id: z.number().int().positive().optional().describe("Single-update resource ID."),
        title: z.string().optional().describe("Single-update SEO title; empty string clears it."),
        description: z.string().optional().describe("Single-update SEO description; empty string clears it."),
        focusKeyword: z.string().optional().describe("Single-update focus keyword; empty string clears it."),
        jsonFile: nonBlankStringSchema.optional().describe("Batch JSON file containing [{id,title?,description?,focusKeyword?}]. Mutually exclusive with single fields.")
      },
      outputSchema
    },
    createToolCallback("wp_seo_update", context)
  );

  server.registerTool(
    "wp_seo_link_query",
    {
      title: "Query links in WordPress content",
      description: "List and filter links in editable post, page, or product content.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_seo_link_query,
      inputSchema: {
        ...globalInputShape,
        resource: postResourceSchema,
        id: z.number().int().positive().describe("Resource ID."),
        offset: z.number().int().nonnegative().optional().describe("Zero-based result offset."),
        limit: z.number().int().min(1).max(100).optional().describe("Maximum links; follow nextOffset."),
        text: z.string().min(1).optional().describe("Optional exact anchor-text filter."),
        href: z.string().min(1).optional().describe("Optional exact URL filter.")
      },
      outputSchema
    },
    createToolCallback("wp_seo_link_query", context)
  );

  server.registerTool(
    "wp_seo_link_replace",
    {
      title: "Replace links in WordPress content",
      description: "Add, update, or remove links in editable post, page, or product content.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_seo_link_replace,
      inputSchema: {
        ...globalInputShape,
        operation: z.enum(["add", "update", "remove"]).describe("Link write operation."),
        resource: postResourceSchema,
        id: z.number().int().positive().describe("Resource ID."),
        text: z.string().min(1).optional().describe("Add text or optional update/remove anchor filter."),
        href: z.string().min(1).optional().describe("Add URL or existing update/remove URL."),
        newHref: z.string().min(1).optional().describe("Update replacement URL."),
        newText: z.string().min(1).optional().describe("Update replacement anchor text.")
      },
      outputSchema
    },
    createToolCallback("wp_seo_link_replace", context)
  );

  /** Jelly Editor 媒体分类可写字段，共享创建和更新的字段类型。 */
  const mediaCategoryDataShape = {
    /** 分类名称，不允许空白文本。 */
    name: nonBlankStringSchema.optional(),
    /** 分类别名。 */
    slug: z.string().optional(),
    /** 分类说明，空字符串清空。 */
    description: z.string().optional(),
    /** 父分类 ID，0 表示顶级。 */
    parent: z.number().int().nonnegative().optional()
  };

  server.registerTool("wp_media_category_list", {
    title: "List media categories",
    description: "List Jelly Editor media categories, including empty categories by default. Requires its media_category REST endpoint.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_media_category_list,
    inputSchema: {
      ...globalInputShape,
      /** 当前页码，默认 1。 */
      page: z.number().int().positive().optional(),
      /** 每页分类数量，默认 20。 */
      perPage: z.number().int().min(1).max(100).optional(),
      /** 分类名称搜索文本。 */
      search: z.string().optional(),
      /** 限定父分类，0 表示顶级。 */
      parent: z.number().int().nonnegative().optional(),
      /** 是否隐藏空分类，默认 false。 */
      hideEmpty: z.boolean().optional()
    },
    outputSchema
  }, createToolCallback("wp_media_category_list", context));

  server.registerTool("wp_media_category_get", {
    title: "Get media category",
    description: "Read one Jelly Editor media category by ID.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_media_category_get,
    inputSchema: {
      ...globalInputShape,
      /** 需要读取的媒体分类 ID。 */
      categoryId: z.number().int().positive()
    },
    outputSchema
  }, createToolCallback("wp_media_category_get", context));

  server.registerTool("wp_media_category_create", {
    title: "Create media category",
    description: "Create a Jelly Editor media category. Requires manage_categories permission. Use its returned ID in media upload categories.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_media_category_create,
    inputSchema: {
      ...globalInputShape,
      /** 创建字段，必须提供分类名称。 */
      data: z.object({ ...mediaCategoryDataShape, name: nonBlankStringSchema }).strict()
    },
    outputSchema
  }, createToolCallback("wp_media_category_create", context));

  server.registerTool("wp_media_category_update", {
    title: "Update media category",
    description: "Update a Jelly Editor media category. Empty description clears it; parent=0 moves it to the root. Requires manage_categories.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_media_category_update,
    inputSchema: {
      ...globalInputShape,
      /** 需要更新的分类 ID。 */
      categoryId: z.number().int().positive(),
      /** 本次更新的非空分类字段集合。 */
      data: z.object(mediaCategoryDataShape).strict().refine((data) => Object.values(data).some((value) => value !== undefined), "At least one category field is required.")
    },
    outputSchema
  }, createToolCallback("wp_media_category_update", context));

  server.registerTool("wp_media_category_delete", {
    title: "Delete media category",
    description: "Permanently delete a Jelly Editor media category and its assignments, not the media files. Requires force=true and manage_categories.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_media_category_delete,
    inputSchema: {
      ...globalInputShape,
      /** 需要永久删除的分类 ID。 */
      categoryId: z.number().int().positive(),
      /** 显式确认永久删除分类。 */
      force: z.literal(true)
    },
    outputSchema
  }, createToolCallback("wp_media_category_delete", context));

  server.registerTool(
    "wp_media_list",
    {
      title: "List WordPress media",
      description: "Search the media library with pagination. Returns items and pagination totals; use wp_media_get for one attachment.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_list,
      inputSchema: {
        ...globalInputShape,
        /** 列表页码，从 1 开始。 */
        page: z.number().int().positive().optional(),
        /** 单页附件数量，默认 20。 */
        perPage: z.number().int().min(1).max(100).optional().describe("Page size; default 20."),
        /** 媒体搜索文本。 */
        search: z.string().optional(),
        /** 包含的附件 ID 列表。 */
        include: z.array(z.number().int().positive()).optional(),
        /** 排除的附件 ID 列表。 */
        exclude: z.array(z.number().int().positive()).optional(),
        /** 限定所属文章，0 表示未关联文章。 */
        parent: z.number().int().nonnegative().optional().describe("Parent post ID; 0 selects unattached media."),
        /** WordPress 媒体大类。 */
        mediaType: z.enum(["image", "video", "audio", "application", "text"]).optional(),
        /** 精确的媒体 MIME 类型。 */
        mimeType: z.string().optional().describe("MIME type, e.g. image/webp."),
        /** Jelly Editor 媒体分类筛选，匹配任一分类。 */
        categories: z.array(z.number().int().positive()).optional().describe("Jelly Editor media category IDs; matches any. Empty array does not filter.")
      },
      outputSchema
    },
    createToolCallback("wp_media_list", context)
  );

  server.registerTool(
    "wp_media_get",
    {
      title: "Get WordPress media",
      description: "Read an attachment by ID. Use context=edit for raw editable text; requires edit permission.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_get,
      inputSchema: {
        ...globalInputShape,
        /** 要读取的附件 ID。 */
        mediaId: z.number().int().positive(),
        /** 返回展示内容或可编辑原始字段。 */
        context: z.enum(["view", "edit"]).optional()
      },
      outputSchema
    },
    createToolCallback("wp_media_get", context)
  );

  server.registerTool(
    "wp_media_update",
    {
      title: "Update WordPress media",
      description: "Update attachment metadata without replacing its file. Omitted fields stay unchanged; empty strings clear text and post=0 detaches the parent post.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_update,
      inputSchema: {
        ...globalInputShape,
        /** 要更新的附件 ID。 */
        mediaId: z.number().int().positive(),
        /** 本次要修改的非空元数据集合。 */
        data: z.object({
          /** 媒体标题，可显式清空。 */
          title: z.string().optional(),
          /** 媒体替代文本，可显式清空。 */
          altText: z.string().optional(),
          /** 媒体说明文字，可显式清空。 */
          caption: z.string().optional(),
          /** 媒体描述，可显式清空。 */
          description: z.string().optional(),
          /** 媒体别名，由 WordPress 规范化。 */
          slug: z.string().optional(),
          /** 所属文章 ID，0 解除关联。 */
          post: z.number().int().nonnegative().optional(),
          /** 替换全部媒体分类，空数组清空。 */
          categories: z.array(z.number().int().positive()).optional().describe("Replace all Jelly Editor media category IDs; [] clears them.")
        }).strict().refine((data) => Object.values(data).some((value) => value !== undefined), "At least one media field is required.")
      },
      outputSchema
    },
    createToolCallback("wp_media_update", context)
  );

  server.registerTool(
    "wp_media_delete",
    {
      title: "Delete WordPress media permanently",
      description: "Permanently delete an attachment and its files. Requires force=true. Existing content referencing its URL or ID may break.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_delete,
      inputSchema: {
        ...globalInputShape,
        /** 要永久删除的附件 ID。 */
        mediaId: z.number().int().positive(),
        /** 显式确认永久删除附件及其文件。 */
        force: z.literal(true)
      },
      outputSchema
    },
    createToolCallback("wp_media_delete", context)
  );

  server.registerTool("wp_media_batch_import", {
    title: "Batch import WordPress media",
    description: "Import 1–100 local bitmaps sequentially, with per-file metadata and Jelly Editor categories. Validates all paths before uploading. Continues after individual upload failures and returns per-item receipts. No automatic retries; failed requests may have created attachments, so check the library before retrying. Uses the same conversion and cleanup as wp_media_upload.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_media_batch_import,
    inputSchema: {
      ...globalInputShape,
      /** 按顺序上传的文件及其独立元数据，最多 100 个。 */
      items: z.array(z.object({
        /** 服务端允许目录内的本地位图路径。 */
        filePath: nonBlankStringSchema,
        /** 创建附件时关联的文章 ID，0 表示不关联。 */
        post: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe("Parent post ID set in the initial upload; 0 leaves it unattached."),
        /** 附件标题。 */
        title: z.string().optional(),
        /** 附件替代文本。 */
        altText: z.string().optional(),
        /** 附件说明文字。 */
        caption: z.string().optional(),
        /** 附件描述。 */
        description: z.string().optional(),
        /** 上传时分配的 Jelly Editor 媒体分类 ID。 */
        categories: z.array(z.number().int().positive()).optional()
      }).strict()).min(1).max(100)
    },
    outputSchema
  }, createToolCallback("wp_media_batch_import", context));

  server.registerTool(
    "wp_media_upload",
    {
      title: "Upload WordPress media",
      description: "Upload a local bitmap readable by the MCP server process. JPEG and PNG inputs are compressed to WebP in memory before upload; GIF, AVIF, and existing WebP files remain unchanged.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_upload,
      inputSchema: {
        ...globalInputShape,
        filePath: z.string().min(1).describe("Local .avif, .gif, .jpeg, .jpg, .png, or .webp path readable by the MCP server process. JPEG and PNG are uploaded as WebP."),
        /** 上传完成后按实际返回值裁剪回执，不改变上传及失败清理。 */
        detail: z.enum(["summary", "full"]).optional().describe("Default full; summary returns actual attachment identity, URL, alt and classification fields."),
        /** 创建附件时关联的文章 ID，0 表示不关联。 */
        post: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe("Parent post ID set in the initial upload; 0 leaves it unattached."),
        /** 上传后立即随元数据设置的媒体分类 ID。 */
        categories: z.array(z.number().int().positive()).optional().describe("Jelly Editor media category IDs to assign during this upload operation; requires its REST-enabled taxonomy."),
        title: z.string().optional().describe("Media title."),
        altText: z.string().optional().describe("Media alt text."),
        caption: z.string().optional().describe("Media caption."),
        description: z.string().optional().describe("Media description.")
      },
      outputSchema
    },
    createToolCallback("wp_media_upload", context)
  );

  server.registerTool(
    "wp_media_alt_update",
    {
      title: "Update WordPress media alt text",
      description: "Update an existing WordPress media attachment's alt text by ID. Pass an empty altText string to clear it.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_alt_update,
      inputSchema: {
        ...globalInputShape,
        mediaId: z.number().int().positive().describe("Media attachment ID."),
        altText: z.string().describe("Replacement media alt text; use an empty string to clear it."),
        /** 按实际响应生成摘要，不回显未核实的提交值。 */
        detail: z.enum(["summary", "full"]).optional().describe("Default full; summary returns actual id, source_url and alt_text.")
      },
      outputSchema
    },
    createToolCallback("wp_media_alt_update", context)
  );

  registerElementorTool(
    server,
    context,
    "wp_elementor_pull",
    "Pull Elementor content data",
    "Pull the complete Elementor data tree from a WordPress page or elementor_library item into a versioned local JSON file. Edit only the file's data field, then call wp_elementor_push.",
    {
      ...globalInputShape,
      /** 指定普通页面或 Elementor 模板库内容，默认保持 page 行为。 */
      postType: z.enum(["page", "elementor_library"]).optional().describe("WordPress content type; defaults to page."),
      /** 要拉取的 WordPress 内容 ID。 */
      postId: z.number().int().positive().describe("WordPress page or Elementor library item ID."),
      outputFile: nonBlankStringSchema.optional().describe("Optional local JSON output path. A unique file in WP_API_RESULT_DIR is created when omitted."),
      overwrite: z.boolean().optional().describe("Allow atomic replacement of an existing outputFile. Defaults to false.")
    }
  );

  registerElementorTool(
    server,
    context,
    "wp_elementor_inspect",
    "Inspect local Elementor data",
    "Inspect a versioned local Elementor file without contacting WordPress. Return file hashes and tree statistics, resolve one JSON Pointer, or find a bounded set of elements by ID, widget type, or text.",
    {
      dataFile: nonBlankStringSchema.describe("Versioned local JSON file created by wp_elementor_pull."),
      jsonPointer: nonBlankStringSchema.optional().describe("RFC 6901 pointer from the file root, such as /data/0/settings/title. Cannot be combined with element filters."),
      elementId: nonBlankStringSchema.optional().describe("Exact Elementor element ID filter."),
      widgetType: nonBlankStringSchema.optional().describe("Exact Elementor widgetType filter."),
      searchText: nonBlankStringSchema.optional().describe("Case-insensitive text search across each element's own fields, excluding descendants."),
      includeSubtree: z.boolean().optional().describe("Include the complete descendant tree for an exact elementId match. Defaults to false and requires elementId when true."),
      limit: z.number().int().min(1).max(100).optional().describe("Maximum matched elements returned. Defaults to 20.")
    }
  );

  registerElementorTool(
    server,
    context,
    "wp_elementor_edit",
    "Edit local Elementor data",
    "Atomically edit a versioned local Elementor file without contacting WordPress. Requires the latest file SHA-256 from pull, inspect, or a previous edit and validates the complete tree before replacing the file.",
    {
      dataFile: nonBlankStringSchema.describe("Versioned local JSON file created by wp_elementor_pull."),
      expectedFileSha256: z.string().regex(/^[a-f0-9]{64}$/).describe("Current file SHA-256 returned by pull, inspect, or the previous edit."),
      operations: z.array(elementorEditOperationSchema).min(1).max(100).optional().describe("Up to 100 ordered local tree operations. Do not provide together with operationsFile."),
      operationsFile: nonBlankStringSchema.optional().describe("Local JSON file containing the operations array. Do not provide together with operations.")
    }
  );

  registerElementorTool(
    server,
    context,
    "wp_elementor_push",
    "Push Elementor content data",
    "Validate and upload a versioned local Elementor JSON file. The embedded site, post type, content ID, and baseline revision prevent accidental or concurrent overwrites; successful pushes refresh Elementor caches and update the local baseline atomically.",
    {
      ...globalInputShape,
      dataFile: nonBlankStringSchema.describe("Versioned local JSON file created by wp_elementor_pull. Edit only its data field before pushing.")
    }
  );

  server.registerTool(
    "wp_inquiry_list",
    {
      title: "List Inquiry inquiries",
      description: "Read a filtered page of non-spam Inquiry inquiry submissions. This tool is read-only.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_inquiry_list,
      inputSchema: {
        ...globalInputShape,
        search: z.string().optional().describe("Search submission content, page title, or country."),
        /** 摘要保留原有分页和定位字段，全文模式适合批量正文分析。 */
        detail: z.enum(["summary", "full"]).optional().describe("Default full for compatibility. Summary omits submission content; full reads content in the same page without per-item calls. is_read does not mean processed."),
        page: z.number().int().positive().optional().describe("Page number."),
        perPage: z.number().int().min(1).max(100).optional().describe("Items per page."),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive start date in YYYY-MM-DD format."),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive end date in YYYY-MM-DD format."),
        orderBy: z.enum(["id", "created_at", "page_title", "country"]).optional().describe("Sort field."),
        order: z.enum(["ASC", "DESC"]).optional().describe("Sort direction.")
      },
      outputSchema
    },
    createToolCallback("wp_inquiry_list", context)
  );

  server.registerTool(
    "wp_inquiry_get",
    {
      title: "Get Inquiry inquiry",
      description: "Read one non-spam Inquiry inquiry submission by ID. This tool is read-only.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_inquiry_get,
      inputSchema: {
        ...globalInputShape,
        id: z.number().int().positive().describe("Inquiry ID.")
      },
      outputSchema
    },
    createToolCallback("wp_inquiry_get", context)
  );

  const packageTypeSchema = z.enum(["plugin", "theme"]).describe("WordPress package type.");

  server.registerTool(
    "wp_package_list",
    {
      title: "List WordPress packages",
      description: "List installed plugins or themes.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_package_list,
      inputSchema: {
        ...globalInputShape,
        packageType: packageTypeSchema,
        status: z.enum(["active", "inactive"]).optional().describe("Optional activation status filter."),
        search: z.string().optional().describe("Optional plugin search text; ignored for themes.")
      },
      outputSchema
    },
    createToolCallback("wp_package_list", context)
  );

  server.registerTool(
    "wp_package_get",
    {
      title: "Get WordPress package",
      description: "Get an installed plugin or theme.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_package_get,
      inputSchema: {
        ...globalInputShape,
        packageType: packageTypeSchema,
        package: nonBlankStringSchema.describe("Plugin file slug or theme stylesheet slug.")
      },
      outputSchema
    },
    createToolCallback("wp_package_get", context)
  );

  for (const [toolName, title, description] of [
    ["wp_package_install", "Install WordPress package", "Install a plugin or theme from a local zip file."],
    ["wp_package_update", "Update WordPress package", "Update a plugin or theme from a local zip file."]
  ] as const) {
    server.registerTool(
      toolName,
      {
        title,
        description,
        annotations: WP_API_TOOL_ANNOTATIONS[toolName],
        inputSchema: {
          ...globalInputShape,
          packageType: packageTypeSchema,
          file: nonBlankStringSchema.describe("Local .zip path readable by the MCP server process.")
        },
        outputSchema
      },
      createToolCallback(toolName, context)
    );
  }

  server.registerTool(
    "wp_package_activate",
    {
      title: "Activate WordPress package",
      description: "Activate an installed plugin or switch to an installed theme.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_package_activate,
      inputSchema: {
        ...globalInputShape,
        packageType: packageTypeSchema,
        package: nonBlankStringSchema.describe("Plugin file slug or theme stylesheet slug.")
      },
      outputSchema
    },
    createToolCallback("wp_package_activate", context)
  );

  server.registerTool(
    "wp_package_deactivate",
    {
      title: "Deactivate WordPress plugin",
      description: "Deactivate an installed plugin. Themes are not supported by this operation.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_package_deactivate,
      inputSchema: {
        ...globalInputShape,
        packageType: z.literal("plugin").describe("Must be plugin; themes do not support deactivation."),
        package: nonBlankStringSchema.describe("Plugin file slug.")
      },
      outputSchema
    },
    createToolCallback("wp_package_deactivate", context)
  );

  for (const [toolName, title, description] of [
    ["wp_package_pack_theme", "Package WordPress theme", "Package a local theme folder as a WordPress-installable zip file."],
    ["wp_package_pack_plugin", "Package WordPress plugin", "Package a local plugin folder as a WordPress-installable zip file."]
  ] as const) {
    server.registerTool(
      toolName,
      {
        title,
        description,
        annotations: WP_API_TOOL_ANNOTATIONS[toolName],
        inputSchema: {
          folderPath: z.string().min(1).describe("Local theme or plugin folder path readable by the MCP server process."),
          outputPath: z.string().min(1).optional().describe("Optional output .zip path. Defaults to <folder-name>.zip beside the source folder.")
        },
        outputSchema
      },
      createToolCallback(toolName, context)
    );
  }
}

/** 创建已经注册 wp-api 工具的 MCP server 实例，并在初始化响应中提供服务级调用指引。 */
export function createWpApiMcpServer(context: WpApiToolContext = {}): McpServer {
  const server = new McpServer({
    name: "wp-api",
    version: "2.3.0"
  }, {
    /** 向 MCP 客户端说明跨工具工作流、结果读取和写入恢复约定。 */
    instructions: WP_API_SERVER_INSTRUCTIONS
  });
  registerWpApiTools(server, context);
  return server;
}

/** 使用 stdio transport 启动 wp-api MCP server。 */
export async function startStdioServer(context: WpApiToolContext = {}): Promise<void> {
  const server = createWpApiMcpServer(context);
  await server.connect(new StdioServerTransport());
}
