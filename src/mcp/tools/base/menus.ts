import { createMenus, deleteMenus, queryMenus, updateMenus } from "../../../features/base/menus/service.js";
import { z } from "zod";
import { nonBlankStringSchema, globalInputShape, deleteInputShape, upsertInputShape } from "../../schemas/common.js";
import { remote, upsert, type ToolDefinition } from "../../registry/definition.js";

/** 菜单创建与更新共用的可写字段 schema。 */
const menuDataShape = {
  /** 目标名称。 */
  name: z.string().optional(),
  /** 对象的固定链接别名。 */
  slug: z.string().optional(),
  /** 对象的描述内容。 */
  description: z.string().optional(),
  /** 菜单关联的主题位置，空数组取消分配。 */
  locations: z.array(nonBlankStringSchema).optional().describe("Replace this menu’s locations. [] unassigns all."),
  /** 自动追加新发布的顶级页面。 */
  autoAdd: z.boolean().optional().describe("Auto-add new top-level pages."),
};

/** 菜单项创建与更新共用的可写字段 schema。 */
const menuItemDataSchema = z
  .object({
    /** 所属菜单的标识。 */
    menuId: z.number().int().positive().optional().describe("Required on create. Changing moves the item."),
    /** 对象标题。 */
    title: z.string().optional().describe("Required for custom items."),
    /** 菜单项的来源类型。 */
    type: z
      .enum(["custom", "post_type", "taxonomy", "post_type_archive"])
      .optional()
      .describe("Defaults to custom on create."),
    /** 菜单项指向的地址。 */
    url: z.string().optional().describe("Required for custom items."),
    /** 菜单项引用的对象类型。 */
    object: nonBlankStringSchema.optional().describe("Source type, e.g. page."),
    /** 菜单项引用的对象标识。 */
    objectId: z.number().int().positive().optional().describe("Required for post_type and taxonomy."),
    /** 父对象标识，零表示顶级。 */
    parent: z.number().int().nonnegative().optional().describe("Parent item ID. 0 for root."),
    /** 菜单项从一开始的顺序号。 */
    menuOrder: z.number().int().positive().optional().describe("One-based position."),
    /** 指定在当前窗口或新窗口打开链接。 */
    target: z.enum(["", "_blank"]).optional().describe("Empty for same window."),
    /** 菜单链接样式类，空数组清除现有值。 */
    classes: z.array(z.string()).optional().describe("CSS classes. [] clears."),
    /** 菜单链接关系属性，空数组清除。 */
    xfn: z.array(z.string()).optional().describe("[] clears."),
    /** 对象的描述内容。 */
    description: z.string().optional(),
    /** 菜单项的链接标题属性。 */
    attrTitle: z.string().optional().describe("Link title attribute text."),
    /** 对象的状态值。 */
    status: z.enum(["publish", "draft"]).optional(),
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
      "Classic menus: list directory, get ordered tree including drafts, item reads one link (full for all fields), locations lists theme slots.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 查询支持文本查找和详情级别，由领域服务处理详情。 */
    query: "domain",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择菜单目录、菜单树、菜单项或主题位置。 */
      operation: z.enum(["list", "get", "item", "locations"]),
      /** 单个目标对象的标识。 */
      id: z.number().int().positive().optional().describe("Required for get (menu ID) or item (item ID)."),
      /** 用于筛选列表的搜索文本。 */
      search: z.string().optional().describe("List-only menu-name search."),
      /** 在菜单列表中附带位置分配信息。 */
      includeLocations: z.boolean().optional().describe("List-only. Default false."),
      /** 仅分页菜单目录，单个菜单树始终完整读取。 */
      page: z.number().int().positive().optional().describe("List-only menu page."),
      /** 每页菜单数量，不对树内节点分页。 */
      perPage: z.number().int().min(1).max(100).optional().describe("List only."),
    }),
    /** 调用对应的领域服务。 */
    handler: remote(queryMenus),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_menu_upsert",
    /** 批量文件必须位于允许读取的目录内。 */
    localPath: "jsonFile",
    /** 客户端展示标题。 */
    title: "Upsert WordPress navigation menu",
    /** 调用条件和操作说明。 */
    description: "Write classic menus or items. Each location may be assigned once per batch.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择菜单或菜单项。 */
      target: z.enum(["menu", "item"]),
      ...upsertInputShape(z.union([z.object(menuDataShape).strict(), menuItemDataSchema])),
    }),
    /** 调用对应的领域服务。 */
    handler: upsert(remote(createMenus), remote(updateMenus)),
  },
  {
    /** 工具的协议名称。 */
    name: "wp_menu_delete",
    /** 客户端展示标题。 */
    title: "Delete WordPress navigation menu",
    /** 调用条件和操作说明。 */
    description: "Permanently delete classic menus or menu items.",
    /** 操作的副作用与重试提示。 */
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    /** 连接解析方式。 */
    connection: "authenticated",
    /** 构造本工具的请求参数。 */
    inputSchema: () => ({
      ...globalInputShape,
      /** 选择菜单或菜单项。 */
      target: z.enum(["menu", "item"]),
      ...deleteInputShape,
    }),
    /** 调用对应的领域服务。 */
    handler: remote(deleteMenus),
  },
] as const satisfies readonly ToolDefinition[];
