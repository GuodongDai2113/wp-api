import { createMenus, deleteMenus, queryMenus, updateMenus } from "../../../features/base/menus/service.js";
import { z } from "zod";
import { nonBlankStringSchema, globalInputShape } from "../../schemas/common.js";
import { remote, type ToolDefinition } from "../../registry/definition.js";

/** 菜单创建与更新共用的可写字段 schema。 */
const menuDataShape = {
  /** 目标名称。 */
  name: z.string().optional().describe("Menu name."),
  /** 对象的固定链接别名。 */
  slug: z.string().optional().describe("Menu slug."),
  /** 对象的描述内容。 */
  description: z.string().optional().describe("Menu description."),
  /** 菜单关联的主题位置，空数组取消分配。 */
  locations: z
    .array(nonBlankStringSchema)
    .optional()
    .describe(
      "Theme menu location names. Updating replaces this menu's complete location assignment; use [] to unassign it from all locations.",
    ),
  /** 自动追加新发布的顶级页面。 */
  autoAdd: z.boolean().optional().describe("Automatically add newly created top-level pages to this menu."),
};

/** 菜单项创建与更新共用的可写字段 schema。 */
const menuItemDataSchema = z
  .object({
    /** 所属菜单的标识。 */
    menuId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Parent menu term ID. Required when creating; updating it moves the item to another menu."),
    /** 对象标题。 */
    title: z.string().optional().describe("Menu item title. Required for custom items."),
    /** 菜单项的来源类型。 */
    type: z
      .enum(["custom", "post_type", "taxonomy", "post_type_archive"])
      .optional()
      .describe("Source type; defaults to custom when creating."),
    /** 菜单项指向的地址。 */
    url: z.string().optional().describe("Destination URL. Required for custom items."),
    /** 菜单项引用的对象类型。 */
    object: nonBlankStringSchema.optional().describe("Source object type, such as page, post, or category."),
    /** 菜单项引用的对象标识。 */
    objectId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Source post or term ID. Required for post_type and taxonomy items."),
    /** 父对象标识，零表示顶级。 */
    parent: z.number().int().nonnegative().optional().describe("Parent menu item ID; use 0 for a top-level item."),
    /** 菜单项从一开始的顺序号。 */
    menuOrder: z.number().int().positive().optional().describe("One-based position within the menu."),
    /** 指定在当前窗口或新窗口打开链接。 */
    target: z
      .enum(["", "_blank"])
      .optional()
      .describe("Link target; use _blank for a new browsing context or an empty string for the current context."),
    /** 菜单链接样式类，空数组清除现有值。 */
    classes: z.array(z.string()).optional().describe("CSS classes for the menu link; [] clears them."),
    /** 菜单链接关系属性，空数组清除。 */
    xfn: z.array(z.string()).optional().describe("XFN relationship values; [] clears them."),
    /** 对象的描述内容。 */
    description: z.string().optional().describe("Menu item description."),
    /** 菜单项的链接标题属性。 */
    attrTitle: z.string().optional().describe("Link title attribute text."),
    /** 对象的状态值。 */
    status: z.enum(["publish", "draft"]).optional().describe("Menu item status."),
    /** 已注册的 REST 元数据字段。 */
    meta: z.record(z.unknown()).optional().describe("Registered menu-item REST meta fields."),
  })
  .strict();

/** 本组工具的协议声明和领域处理函数。 */
export const menusTools = [
  {
    /** 工具的协议名称。 */
    name: "wp_menu_query",
    /** 客户端展示标题。 */
    title: "Query WordPress navigation menus",
    /** 调用条件和操作说明。 */
    description:
      "Read compact classic menu trees. list returns one page of menus with complete item trees; get returns one complete tree. Nodes contain id, title, url and children; sibling order is array order. Full detail also returns only the tree.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 支持在本次响应中查找文本。 */
    supportsFind: true,
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择菜单列表或单个菜单读取。 */
      operation: z.enum(["list", "get"]).describe("Query operation."),
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().optional().describe("Get-only menu term ID."),
      /** 用于筛选列表的搜索文本。 */
      search: z.string().optional().describe("List-only menu-name search."),
      /** 在菜单列表中附带位置分配信息。 */
      includeLocations: z.boolean().optional().describe("List-only. Default false."),
      /** 仅分页菜单目录，单个菜单树始终完整读取。 */
      page: z.number().int().positive().optional().describe("List-only menu page."),
      /** 每页菜单数量，不对树内节点分页。 */
      perPage: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe("List-only menus per page; each menu includes its complete tree."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(queryMenus),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_menu_create",
    /** 客户端展示标题。 */
    title: "Create WordPress navigation menu",
    /** 调用条件和操作说明。 */
    description:
      "Create one menu or menu item from data, or batch create from a JSON object-array file. Set item=true for menu items.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择菜单或菜单项。 */
      item: z.boolean().optional().describe("True creates menu items; default false creates menus."),
      /** 单项写入的业务字段。 */
      data: z
        .union([z.object(menuDataShape).strict(), menuItemDataSchema])
        .optional()
        .describe("Single-create data matching item."),
      /** 批量操作读取的本地 JSON 文件路径。 */
      jsonFile: nonBlankStringSchema
        .optional()
        .describe("Batch JSON file containing [{data,id?}]. Mutually exclusive with data."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(createMenus),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_menu_update",
    /** 客户端展示标题。 */
    title: "Update WordPress navigation menu",
    /** 调用条件和操作说明。 */
    description: "Update one menu or menu item from id/data, or batch update from JSON. Set item=true for menu items.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择菜单或菜单项。 */
      item: z.boolean().optional().describe("True updates menu items; default false updates menus."),
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().optional().describe("Single-update ID."),
      /** 单项写入的业务字段。 */
      data: z
        .union([z.object(menuDataShape).strict(), menuItemDataSchema])
        .optional()
        .describe("Single-update data matching item."),
      /** 批量操作读取的本地 JSON 文件路径。 */
      jsonFile: nonBlankStringSchema
        .optional()
        .describe("Batch JSON file containing [{id,data}]. Mutually exclusive with id/data."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(updateMenus),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_menu_delete",
    /** 客户端展示标题。 */
    title: "Delete WordPress navigation menu",
    /** 调用条件和操作说明。 */
    description:
      "Delete one menu or menu item by id, or batch delete from JSON. Set item=true for menu items; menus require force=true.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择菜单或菜单项。 */
      item: z.boolean().optional().describe("True deletes menu items; default false deletes menus."),
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().optional().describe("Single-delete ID."),
      /** 批量操作读取的本地 JSON 文件路径。 */
      jsonFile: nonBlankStringSchema
        .optional()
        .describe("Batch JSON file containing [{id}]. Mutually exclusive with id."),
      /** 确认永久删除资源。 */
      force: z.boolean().optional().describe("Required true for menus; optional permanent deletion for menu items."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(deleteMenus),
  },
] as const satisfies readonly ToolDefinition[];
