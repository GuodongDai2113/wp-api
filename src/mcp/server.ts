import { withExtensionScope } from "../features/support/extension-scope.js";
import { getResourceNames } from "../features/base/resources/definitions.js";
import { resolveProjection } from "./support/projection.js";
import { queryFindSchema } from "./support/query-find.js";
import { measureToolCall, writeDiagnostic } from "./diagnostics.js";
import { toToolResult } from "./result-presenter.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { readProjectPackageVersion } from "../project.js";

import { executeWpApiTool, type WpApiToolContext, type WpApiToolInput, type WpApiToolName } from "./router.js";
import { normalizeRestApiDomain } from "../features/base/router/service.js";
import { getSchemaNames, WP_SCHEMA_SECTIONS } from "../features/base/schema/service.js";
import { WP_API_SERVER_INSTRUCTIONS } from "./instructions.js";
import { isToolEnabled, validateExtensions } from "./extensions.js";
import { toolError } from "./support/tool-error.js";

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

/** `wp_route_query` 使用的裸域名 schema，固定由服务端拼接 HTTPS 和 REST 路径。 */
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

/** MCP 工具统一返回结构的 schema。 */
const outputSchema = {
  result: z.unknown()
};

/** 所有 MCP 工具的副作用、幂等性和外部交互提示。 */
export const WP_API_TOOL_ANNOTATIONS = {
  /** 设置读取只访问远端，不修改站点。 */
  wp_settings_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  /** 设置更新覆盖指定字段，相同值可重复提交。 */
  wp_settings_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_client_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  wp_schema_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  wp_route_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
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
  wp_link_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_link_replace: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  wp_media_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  wp_media_upload: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_media_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_media_delete: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  /** 创建远端空文档，不可自动重试以免重复创建。 */
  wp_elementor_create: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  wp_elementor_pull: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  /** 活动 Kit 设置查询只读取远端站点，不创建本地文件或修改数据。 */
  wp_elementor_kit_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  /** 全站缓存清理会删除可重新生成的缓存文件。 */
  wp_elementor_cache_refresh: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  /** 设置工具包含写入操作，按可修改文档的工具声明。 */
  wp_elementor_settings: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  wp_elementor_push: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  wp_packages_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  /** ZIP 安装可能覆盖现有插件或主题，不允许假设可安全重放。 */
  wp_packages_install: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  wp_packages_activate: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_packages_deactivate: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  wp_inquiry_query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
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
  title: z.string().optional().describe("Content resource title."),
  slug: z.string().optional().describe("Resource slug."),
  status: z.string().optional().describe("Content resource status."),
  excerpt: z.string().optional().describe("Content resource excerpt."),
  content: z.string().optional().describe("Content resource body content."),
  contentFile: z.string().optional().describe("Local content file path readable by the MCP server process."),
  // 是否在上传前把解析出的 HTML 正文转换为 Gutenberg 区块标记。
  gutenberg: z.boolean().optional().describe("Convert resolved HTML content to WordPress Gutenberg block markup before upload."),
  featuredMedia: z.number().int().nonnegative().optional().describe("Featured media attachment ID; use 0 to clear the current featured image."),
  categories: z.array(z.number().int().positive()).optional().describe("Category IDs mapped by the registered resource configuration; an empty array clears assignments. Only supported when a category field is registered."),
  meta: z.record(z.unknown()).optional().describe("Registered REST meta: changed keys only; null deletes, arrays replace, omitted keys stay."),
  metaFile: nonBlankStringSchema.optional().describe("Local JSON file containing the complete registered WordPress REST meta object. Do not provide together with meta.")
};

/** Taxonomy 类型资源 create/update 使用的输入字段。 */
const taxonomyResourceBodyShape = {
  name: z.string().optional().describe("Taxonomy term name."),
  slug: z.string().optional().describe("Taxonomy term slug."),
  description: z.string().optional().describe("Taxonomy term description."),
  parent: z.number().int().nonnegative().optional().describe("Parent ID for hierarchical taxonomies; use 0 to remove the parent."),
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
  object: nonBlankStringSchema.optional().describe("Source object type, such as page, post, or category."),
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

/** 创建绑定具体工具名和上下文的 MCP 回调，并统一返回单份结构化结果。 */
function createToolCallback(toolName: WpApiToolName, context: WpApiToolContext) {
  return async (input: WpApiToolInput) => measureToolCall(toolName, async () => {
    try { return await toToolResult(
    toolName,
    await executeWpApiTool(toolName, input, context),
    context,
    typeof input.id === "number" ? input.id : undefined,
    input.detail === "full" ? "full" : "overview",
    input
    ); } catch (error) {
      const failure = toolError(error);
      return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(failure) }] };
    }
  }, context.diagnostics ? writeDiagnostic : undefined);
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
function registerScopedTools(server: McpServer, context: WpApiToolContext = {}): void {
  /** WordPress 原生 REST 资源名称的 MCP 校验 schema。 */
  const resourceSchema = z.enum(getResourceNames() as [string, ...string[]]);

  /** WordPress post 类型资源名称 schema。 */
  const postResourceSchema = z.enum(getResourceNames("post") as [string, ...string[]]);

  /** WordPress taxonomy 类型资源名称 schema。 */
  const taxonomyResourceSchema = z.enum(getResourceNames("taxonomy") as [string, ...string[]]);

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


  context = { ...context };
  validateExtensions(context.extensions);
  const originalServer = server;
  /** 本项目注册入口使用 Zod 字段映射，保留 SDK 回调及配置的静态类型。 */
  const registerTool = originalServer.registerTool<z.ZodRawShape, z.ZodRawShape>;
  // 只拦截注册入口，不改变原服务器方法绑定或已创建的协议实例。
  server = new Proxy(server, {
    /** 跳过未启用的领域注册；基础工具始终存在。 */
    get(target, property, receiver) {
      if (property !== "registerTool") return Reflect.get(target, property, receiver);
      /** 只过滤工具名称，不改变回调输入或绑定。 */
      return (...[name, definition, callback]: Parameters<typeof registerTool>) => {
        if (isToolEnabled(name, context.extensions)) {
          return registerTool.call(originalServer, name, {
            ...definition,
            inputSchema: {
              ...definition.inputSchema,
              // 统一查询工具的响应内字符定位；远端 search 仍由各领域处理。
              ...(name.endsWith("_query") ? { find: queryFindSchema.optional().describe("Find literal text in this response before overview trimming. Returns paths and snippets only. Does not search other pages; explicit fields still restrict data. Not available for count or exportOnly.") } : {}),
              /** 由 agent 选择概览或完整输出，不限制响应大小。 */
              detail: z.enum(["overview", "full"]).optional().describe("Choose overview (default) for concise fields or full for the complete requested result. No output byte or item caps. Explicit filters and upstream pagination still apply.")
            }
          }, callback);
        }
        return undefined;
      };
    }
  });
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
    "wp_schema_query",
    {
      title: "Query WordPress data schema",
      description: "Read local field definitions, constraints and examples for WordPress, Jelly and Elementor.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_schema_query,
      inputSchema: {
        schema: z.enum(getSchemaNames()).optional().describe("Schema name; omitted returns the catalog."),
        section: z.enum(WP_SCHEMA_SECTIONS).optional().describe("Section: overview (default), write, response, example, or full.")
      },
      outputSchema
    },
    createToolCallback("wp_schema_query", context)
  );

  server.registerTool(
    "wp_route_query",
    {
      title: "Query WordPress REST API routes",
      description: "Query live REST metadata: domain uses anonymous HTTPS; client uses saved credentials and its configured site URL. MCP filters and summarizes routes, arguments and fields. Declared methods are not proof of permission to execute them. Use full for exact definitions.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_route_query,
      inputSchema: {
        /** 匿名模式的目标裸域名，与 client 二选一。 */
        domain: restApiDomainSchema.optional().describe("Anonymous mode (default): bare domain such as example.com. Required unless client is provided; mutually exclusive with client."),
        /** 认证模式使用已保存客户的站点地址和凭据。 */
        client: nonBlankStringSchema.optional().describe("Saved client name: query metadata with its credentials. Omit domain."),
        apiPath: nonBlankStringSchema.optional().describe("REST path beginning with wp-json, for example wp-json, wp-json/wp/v2/posts, or wp-json/jelly-inquiry/v1/settings. Defaults to wp-json. The shorter wp/v2/posts form is also accepted."),
        search: nonBlankStringSchema.optional().describe("Case-insensitive route/namespace or selected argument/field name filter."),
        offset: z.number().int().nonnegative().optional().describe("Directory offset; default 0."),
        limit: z.number().int().min(1).optional().describe("Directory page size; default 20."),
        detail: z.enum(["overview", "full"]).optional().describe("Default overview: compact summaries and main constraints. Full: exact selected definitions, or raw response without section."),
        /** 显式选择需要披露的目录，省略时只返回当前层级概览。 */
        section: z.enum(["routes", "arguments", "fields"]).optional().describe("routes: root directory; arguments/fields: specific apiPath directory. Omit for overview."),
        /** 按业务 HTTP 方法筛选参数，不改变读取元数据使用的 OPTIONS 方法。 */
        httpMethod: z.string().regex(/^[A-Za-z]+$/).optional().describe("Filter arguments by HTTP method, e.g. POST; not the metadata request method."),
        /** 精确选择顶层参数或字段，完整模式保留其所有嵌套约束。 */
        names: z.array(nonBlankStringSchema).min(1).optional().describe("Exact top-level argument/field names. Combine with detail=full to read their complete nested definitions."),
        /** 单字段完整定义内部的嵌套路径，返回完整子树及祖先约束。 */
        propertyPath: z.array(nonBlankStringSchema).min(1).max(20).optional().describe("Nested property names inside one selected name; requires detail=full and fields/arguments. Array items are traversed automatically; ancestor constraints are preserved.")
      },
      outputSchema
    },
    createToolCallback("wp_route_query", context)
  );

  server.registerTool(
    "wp_resource_query",
    {
      title: "Query WordPress resources",
      description: "Count, list, or get one WordPress or Jelly Catalog resource. Overview lists return identity, status and taxonomy fields; use fields or full for custom data. List mode can export every match to the same JSON object-array format accepted by batch update and create.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_resource_query,
      inputSchema: {
        ...globalInputShape,
        /** 精确选择返回实体字段，优先于概览和完整模式，不影响导出文件。 */
        fields: z.array(z.string()).min(1).refine((fields) => {
          try { resolveProjection({ fields }, [], "full"); return true; } catch { return false; }
        }, "Use safe dot-separated field paths.").optional().describe("Exact entity fields for get/list, e.g. id, title, meta.custom_field. Overrides detail; does not filter exports."),
        /** 选择计数、分页列表或按 ID 读取。 */
        operation: z.enum(["count", "list", "get"]).describe("Query operation. count returns totals, list returns one page, and get returns one resource by id."),
        target: resourceTargetSchema,
        search: z.string().optional().describe("Search text for count or list."),
        status: z.string().optional().describe("Resource status filter for count or list."),
        include: z.array(z.number().int().positive()).optional().describe("Optional resource ID whitelist for count or list."),
        /** taxonomy 父级筛选，0 表示仅查询顶级术语。 */
        parent: z.number().int().nonnegative().optional().describe("Taxonomy parent filter; 0 selects top-level terms."),
        /** taxonomy 查询是否隐藏空术语。 */
        hideEmpty: z.boolean().optional().describe("Taxonomy only. Hide terms with no assigned objects."),
        id: z.number().int().positive().optional().describe("Required only for operation=get."),
        context: z.enum(["view", "edit"]).optional().describe("Get context. edit exposes raw content and edit-only meta; requires object edit permission."),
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
      description: "Read compact classic menu trees. list returns one page of menus with complete item trees; get returns one complete tree. Nodes contain id, title, url and children; sibling order is array order. Full detail also returns only the tree.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_menu_query,
      inputSchema: {
        ...globalInputShape,
        /** 选择菜单列表或单个菜单读取。 */
        operation: z.enum(["list", "get"]).describe("Query operation."),
        id: z.number().int().positive().optional().describe("Get-only menu term ID."),
        search: z.string().optional().describe("List-only menu-name search."),
        includeLocations: z.boolean().optional().describe("List-only. Default false."),
        /** 仅分页菜单目录，单个菜单树始终完整读取。 */
        page: z.number().int().positive().optional().describe("List-only menu page."),
        /** 每页菜单数量，不对树内节点分页。 */
        perPage: z.number().int().min(1).max(100).optional().describe("List-only menus per page; each menu includes its complete tree.")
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
    "wp_settings_query",
    {
      /** 设置读取工具的展示名称。 */
      title: "Query WordPress settings",
      /** 说明读取范围和认证权限要求。 */
      description: "Read site settings through GET /wp/v2/settings. Requires permission to manage site settings; returns fields exposed by WordPress and active plugins.",
      /** 声明只读工具行为。 */
      annotations: WP_API_TOOL_ANNOTATIONS.wp_settings_query,
      /** 复用已保存连接与同源站点参数。 */
      inputSchema: { ...globalInputShape },
      outputSchema
    },
    createToolCallback("wp_settings_query", context)
  );

  server.registerTool(
    "wp_settings_update",
    {
      /** 设置更新工具的展示名称。 */
      title: "Update WordPress settings",
      /** 说明部分更新及远端模式校验规则。 */
      description: "Update site settings through POST /wp/v2/settings. Send only changed REST settings in data using native field names. WordPress validates permissions and values. Returns the server response.",
      /** 声明具有覆盖语义的写入行为。 */
      annotations: WP_API_TOOL_ANNOTATIONS.wp_settings_update,
      /** 更新参数与连接选择字段。 */
      inputSchema: {
        ...globalInputShape,
        /** 非空设置对象，允许原生设置和插件公开的 JSON 字段。 */
        data: z.record(z.unknown()).refine((value) => Object.keys(value).length > 0, "Provide at least one setting.").describe("Changed settings, e.g. {title: 'My site', posts_per_page: 10}. Use native REST names; omitted settings are not submitted.")
      },
      outputSchema
    },
    createToolCallback("wp_settings_update", context)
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
    "wp_link_query",
    {
      title: "Query links in WordPress content",
      description: "List and filter links in editable registered content resources.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_link_query,
      inputSchema: {
        ...globalInputShape,
        resource: postResourceSchema,
        id: z.number().int().positive().describe("Resource ID."),
        offset: z.number().int().nonnegative().optional().describe("Zero-based result offset."),
        limit: z.number().int().min(1).optional().describe("Maximum links; follow nextOffset."),
        text: z.string().min(1).optional().describe("Optional exact anchor-text filter."),
        href: z.string().min(1).optional().describe("Optional exact URL filter.")
      },
      outputSchema
    },
    createToolCallback("wp_link_query", context)
  );

  server.registerTool(
    "wp_link_replace",
    {
      title: "Replace links in WordPress content",
      description: "Add, update, or remove links in editable registered content resources.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_link_replace,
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
    createToolCallback("wp_link_replace", context)
  );

  /** 媒体更新允许提交的完整字段集合。 */
  const mediaDataSchema = z.object({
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
    /** 所属文章 ID，0 表示解除关联。 */
    post: z.number().int().nonnegative().optional(),
  }).strict().refine((data) => Object.values(data).some((value) => value !== undefined), "At least one media field is required.");

  /** 单个媒体上传条目的字段结构。 */
  const mediaUploadItemSchema = z.object({
    /** 服务端允许目录内的本地媒体路径。 */
    filePath: nonBlankStringSchema,
    /** 创建附件时关联的文章 ID，0 表示不关联。 */
    post: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    /** 附件标题。 */
    title: z.string().optional(),
    /** 附件替代文本。 */
    altText: z.string().optional(),
    /** 附件说明文字。 */
    caption: z.string().optional(),
    /** 附件描述。 */
    description: z.string().optional(),
  }).strict();

  server.registerTool(
    "wp_media_query",
    {
      title: "Query WordPress media",
      description: "List filtered media with pagination or get one attachment by ID. Overview lists include URLs and original dimensions; use fields or full for custom data or generated sizes.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_query,
      inputSchema: {
        ...globalInputShape,
        /** 精确选择返回实体字段，优先于概览和完整模式，不影响导出文件。 */
        fields: z.array(z.string()).min(1).refine((fields) => {
          try { resolveProjection({ fields }, [], "full"); return true; } catch { return false; }
        }, "Use safe dot-separated field paths.").optional().describe("Exact entity fields for get/list, e.g. id, title, meta.custom_field. Overrides detail; does not filter exports."),
        /** 选择分页列表或按 ID 读取。 */
        operation: z.enum(["list", "get"]),
        /** get 操作必填的附件 ID。 */
        mediaId: z.number().int().positive().optional(),
        /** get 操作返回展示字段或可编辑原始字段。 */
        context: z.enum(["view", "edit"]).optional(),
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
      },
      outputSchema
    },
    createToolCallback("wp_media_query", context)
  );

  server.registerTool(
    "wp_media_update",
    {
      title: "Update WordPress media",
      description: "Update one attachment or up to 100 attachments. Provide mediaId with data for one item, or items for a batch.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_update,
      inputSchema: {
        ...globalInputShape,
        /** 要更新的附件 ID。 */
        mediaId: z.number().int().positive().optional(),
        /** 本次要修改的非空元数据集合。 */
        data: mediaDataSchema.optional(),
        /** 批量更新条目，和单条参数互斥。 */
        items: z.array(z.object({
          /** 要更新的附件 ID。 */
          mediaId: z.number().int().positive(),
          /** 当前附件要更新的字段。 */
          data: mediaDataSchema
        }).strict()).min(1).max(100).optional()
      },
      outputSchema
    },
    createToolCallback("wp_media_update", context)
  );

  server.registerTool(
    "wp_media_delete",
    {
      title: "Delete WordPress media permanently",
      description: "Permanently delete one attachment or up to 100 attachments and their files. Provide mediaId or mediaIds and force=true.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_delete,
      inputSchema: {
        ...globalInputShape,
        /** 要永久删除的附件 ID。 */
        mediaId: z.number().int().positive().optional(),
        /** 批量永久删除的唯一附件 ID。 */
        mediaIds: z.array(z.number().int().positive()).min(1).max(100).optional(),
        /** 显式确认永久删除附件及其文件。 */
        force: z.literal(true)
      },
      outputSchema
    },
    createToolCallback("wp_media_delete", context)
  );

  server.registerTool(
    "wp_media_upload",
    {
      title: "Upload WordPress media",
      description: "Upload one local file or 1-100 items. JPEG/PNG up to 32 MiB may be optimized to WebP; other files and failed optimizations retain the original. WordPress controls allowed types and sizes. Chinese filenames are supported.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_media_upload,
      inputSchema: {
        ...globalInputShape,
        /** 单文件上传时使用的本地媒体路径。 */
        filePath: z.string().min(1).optional().describe("Single local media file path (Chinese filenames supported); mutually exclusive with items."),
        /** 上传完成后按实际返回值裁剪回执，不改变上传及失败清理。 */

        /** 创建附件时关联的文章 ID，0 表示不关联。 */
        post: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe("Parent post ID set in the initial upload; 0 leaves it unattached."),
        /** 附件标题。 */
        title: z.string().optional().describe("Media title."),
        /** 附件替代文本。 */
        altText: z.string().optional().describe("Media alt text."),
        /** 附件说明文字。 */
        caption: z.string().optional().describe("Media caption."),
        /** 附件描述。 */
        description: z.string().optional().describe("Media description."),
        /** 批量上传条目，和单文件字段互斥。 */
        items: z.array(mediaUploadItemSchema).min(1).max(100).optional()
      },
      outputSchema
    },
    createToolCallback("wp_media_upload", context)
  );

  registerElementorTool(
    server,
    context,
    "wp_elementor_kit_query",
    "Query active Elementor kit settings",
    "Read the site's active Elementor kit ID and its complete stored _elementor_page_settings. Requires this private meta to be exposed through the elementor_library REST endpoint. Does not include computed defaults or modify the site.",
    { ...globalInputShape }
  );

  registerElementorTool(server, context, "wp_elementor_cache_refresh", "Refresh Elementor cache",
    "Clear site-wide Elementor generated CSS/files and element caches using the official DELETE elementor/v1/cache endpoint. Requires manage_options. Files regenerate on demand; does not verify Pro display conditions or clear CDN caches.",
    { ...globalInputShape });

  registerElementorTool(server, context, "wp_elementor_settings", "Read or update Elementor document settings",
    "Read or update document settings using WordPress REST. Explicit conditions use Elementor Pro's built-in templates-conditions REST endpoint ([] clears); omitted conditions are preserved. No companion plugin required. pageSettings merges top-level keys; arrays replace. status/password control WordPress visibility; template controls layout. Verifies persistence then clears cache. Full Document::save is not run: some changes may require manually reapplying settings and saving once in Elementor. Frontend appearance is not verified.", {
      ...globalInputShape,
      /** 明确区分读取和更新，读取操作不接受写入字段。 */
      operation: z.enum(["get", "update"]),
      /** 目标页面或模板库对象的 ID。 */
      postId: z.number().int().positive(),
      /** 目标内容类型，默认普通页面。 */
      postType: z.enum(["page", "elementor_library"]).optional(),
      /** 页面设置按顶层字段合并，保留未指定字段。 */
      pageSettings: z.record(z.unknown()).optional(),
      /** 从现有页面设置删除指定键，用于恢复默认行为。 */
      removePageSettings: z.array(nonBlankStringSchema).max(100).optional(),
      /** 模板显示条件；省略保留，空数组清除。 */
      conditions: z.array(z.string()).max(100).optional(),
      /** 发布状态及私密可见性，只有显式提交 publish 才发布。 */
      status: z.enum(["draft", "publish", "private", "pending"]).optional(),
      /** WordPress 密码保护；空字符串清除，工具回执不输出密码。 */
      password: z.string().optional(),
      /** 原生模板字段映射 _wp_page_template，例如 default、elementor_canvas、elementor_header_footer。 */
      template: nonBlankStringSchema.optional()
    });

  registerElementorTool(server, context, "wp_elementor_create", "Create empty Elementor document",
    "Create an empty Elementor-enabled page or library document, draft by default. Returns post_id and readiness status. Library requires templateType.", {
      ...globalInputShape,
      /** 新文档标题。 */
      title: nonBlankStringSchema,
      /** 远端文章类型，默认普通页面。 */
      postType: z.enum(["page", "elementor_library"]).optional(),
      /** 模板库必填用途，例如 header、footer、page。 */
      templateType: nonBlankStringSchema.optional(),
      /** 默认草稿；只有显式指定时发布。 */
      status: z.enum(["draft", "publish", "private", "pending"]).optional(),
      /** 库显示条件，省略时不设置。 */
      conditions: z.array(z.string()).max(100).optional()
    });

  registerElementorTool(
    server,
    context,
    "wp_elementor_pull",
    "Pull Elementor content data",
    "Export Elementor JSON as a 0.4 template or a decoded data array. Returns file, bytes and sha256. Existing files are never overwritten.",
    {
      ...globalInputShape,
      /** 指定普通页面或 Elementor 模板库内容，默认保持 page 行为。 */
      postType: z.enum(["page", "elementor_library"]).optional().describe("WordPress content type; defaults to page."),
      /** 要拉取的 WordPress 内容 ID。 */
      postId: z.number().int().positive().describe("WordPress page or Elementor library item ID."),
      /** 选择完整模板或元素数组。 */
      format: z.enum(["template", "data"]).optional().describe("Export format; defaults to template."),
      /** 可选的简单 JSON 文件名。 */
      filename: nonBlankStringSchema.optional().describe("Simple .json filename in the exchange directory.")
    }
  );

  registerElementorTool(
    server,
    context,
    "wp_elementor_push",
    "Push Elementor content data",
    "Save an Elementor-enabled target from a 0.4 template or element-array JSON file using WordPress REST. Explicit conditions use Elementor Pro's built-in templates-conditions REST endpoint; omitted conditions are preserved. No companion plugin required. Full Document::save is not run: some changes may require manually reapplying settings and saving once in Elementor. Templates also replace title/page settings. templateType controls document type independently of JSON type. Verifies writes and refreshes caches; stage/recovery report partial outcomes. Input file is unchanged.",
    {
      ...globalInputShape,
      /** 要上传的 JSON 文件路径。 */
      file: nonBlankStringSchema.describe("JSON filename or absolute path directly inside the current project exchange directory (.agents/elementor-page when .agents exists, otherwise elementor-page)."),
      /** 明确指定目标内容 ID。 */
      postId: z.number().int().positive(),
      /** 目标内容类型，默认普通页面。 */
      postType: z.enum(["page", "elementor_library"]).optional(),
      /** wp-api 指定的文档用途，省略时保留库对象已有类型。 */
      templateType: nonBlankStringSchema.optional().describe("Document type such as header/footer; overrides JSON type. Omit to preserve existing library type."),
      /** 显式替换显示条件，空数组清除；省略不修改。 */
      conditions: z.array(z.string()).max(100).optional().describe("Library-only display conditions. [] clears through Pro REST; omitted preserves without calling Pro. Manual editor settings/save may still be needed; frontend appearance is not verified.")
    }
  );

  server.registerTool(
    "wp_inquiry_query",
    {
      title: "Query Inquiry inquiries",
      description: "List filtered non-spam inquiry submissions with pagination or get one submission by ID.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_inquiry_query,
      inputSchema: {
        ...globalInputShape,
        /** 选择分页列表或按 ID 读取。 */
        operation: z.enum(["list", "get"]),
        /** get 操作必填的询价 ID。 */
        id: z.number().int().positive().optional(),
        /** 列表搜索文本。 */
        search: z.string().optional().describe("Search submission content, page title, or country."),
        /** 摘要保留原有分页和定位字段，全文模式适合批量正文分析。 */

        /** 列表页码，从 1 开始。 */
        page: z.number().int().positive().optional().describe("Page number."),
        /** 每页询价数量，范围 1 至 100。 */
        perPage: z.number().int().min(1).max(100).optional().describe("Items per page."),
        /** 包含起始日期。 */
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive start date in YYYY-MM-DD format."),
        /** 包含结束日期。 */
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive end date in YYYY-MM-DD format."),
        /** 列表排序字段。 */
        orderBy: z.enum(["id", "created_at", "page_title", "country"]).optional().describe("Sort field."),
        /** 列表排序方向。 */
        order: z.enum(["ASC", "DESC"]).optional().describe("Sort direction.")
      },
      outputSchema
    },
    createToolCallback("wp_inquiry_query", context)
  );

  const packageTypeSchema = z.enum(["plugin", "theme"]).describe("WordPress package type.");

  server.registerTool("wp_packages_install", {
    title: "Install or update WordPress package",
    description: "Install a plugin or theme from a local ZIP, or update it if already installed. Requires active Chufan and Application Password permissions. The ZIP filename must match the package directory slug. Plugin installation uses a temporary HTTPS media URL and attempts cleanup afterwards.",
    annotations: WP_API_TOOL_ANNOTATIONS.wp_packages_install,
    inputSchema: {
      ...globalInputShape,
      /** 指定安装或更新插件还是主题。 */
      packageType: packageTypeSchema,
      /** 本地 ZIP 必须位于 MCP 允许访问的目录内。 */
      file: nonBlankStringSchema.describe("Local ZIP path within the allowed local roots.")
    },
    outputSchema
  }, createToolCallback("wp_packages_install", context));

  server.registerTool(
    "wp_packages_query",
    {
      title: "Query WordPress packages",
      description: "List installed plugins or themes, or get one package by identifier.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_packages_query,
      inputSchema: {
        ...globalInputShape,
        /** 选择软件包列表或单条读取。 */
        operation: z.enum(["list", "get"]),
        /** 要查询的 WordPress 软件包类型。 */
        packageType: packageTypeSchema,
        /** get 操作必填的插件文件标识或主题 stylesheet。 */
        package: nonBlankStringSchema.optional(),
        /** 可选的激活状态筛选。 */
        status: z.enum(["active", "inactive"]).optional().describe("Optional activation status filter."),
        /** 插件搜索文本，主题查询会忽略。 */
        search: z.string().optional().describe("Optional plugin search text; ignored for themes."),
        /** 列表页码，从 1 开始。 */
        page: z.number().int().positive().optional(),
        /** 每页软件包数量，范围 1 至 100。 */
        perPage: z.number().int().min(1).max(100).optional()
      },
      outputSchema
    },
    createToolCallback("wp_packages_query", context)
  );


  server.registerTool(
    "wp_packages_activate",
    {
      title: "Activate WordPress package",
      description: "Activate an installed WordPress plugin.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_packages_activate,
      inputSchema: {
        ...globalInputShape,
        /** 原生启用操作仅支持插件。 */
        packageType: z.literal("plugin"),
        /** 插件文件标识或主题 stylesheet。 */
        package: nonBlankStringSchema.describe("Plugin file slug or theme stylesheet slug.")
      },
      outputSchema
    },
    createToolCallback("wp_packages_activate", context)
  );

  server.registerTool(
    "wp_packages_deactivate",
    {
      title: "Deactivate WordPress plugin",
      description: "Deactivate an installed plugin. Themes are not supported by this operation.",
      annotations: WP_API_TOOL_ANNOTATIONS.wp_packages_deactivate,
      inputSchema: {
        ...globalInputShape,
        /** 停用操作仅支持插件。 */
        packageType: z.literal("plugin").describe("Must be plugin; themes do not support deactivation."),
        /** 要停用的插件文件标识。 */
        package: nonBlankStringSchema.describe("Plugin file slug.")
      },
      outputSchema
    },
    createToolCallback("wp_packages_deactivate", context)
  );
}

/** 创建已经注册 wp-api 工具的 MCP server 实例，并在初始化响应中提供服务级调用指引。 */
export function createWpApiMcpServer(context: WpApiToolContext = {}): McpServer {
  const server = new McpServer({
    name: "wp-api",
    version: readProjectPackageVersion()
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

/** 使用启动时的拓展快照注册工具及参数，后续配置对象变动不会影响实例。 */
export function registerWpApiTools(server: McpServer, context: WpApiToolContext = {}): void {
  validateExtensions(context.extensions);
  const extensions = context.extensions === undefined ? undefined : [...context.extensions];
  withExtensionScope(extensions, name => isToolEnabled(name, extensions), () => registerScopedTools(server, { ...context, extensions }));
}
