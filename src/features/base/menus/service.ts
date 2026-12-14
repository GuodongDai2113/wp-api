import { toListResult, type Pagination } from "../../support/response.js";
import type { WordPressClient } from "../../../core/index.js";
import { isJsonObject, readJsonObjectArrayFile, type JsonObject } from "../../support/files/json.js";
import { projectResource } from "../../support/projection.js";
import { readMenuTree, type MenuTreeNode } from "./tree.js";
import {
  executeWordPressBatch,
  normalizeWordPressBatchError,
  type WordPressBatchError,
  type WordPressBatchRequest,
} from "../../support/wordpress.js";

/** 菜单批量 JSON 文件允许占用的最大字节数。 */
const MAX_MENU_JSON_BYTES = 25 * 1024 * 1024;

/** WordPress 菜单列表查询输入。 */
export interface MenuListInput {
  /** 菜单名称搜索文本。 */
  search?: string;
  /** 当前页码。 */
  page?: number;
  /** 每页菜单数量。 */
  perPage?: number;
  /** 是否查询主题位置，默认 false。 */
  includeLocations?: boolean;
}

/** 单个菜单树读取输入。 */
export interface MenuGetInput {
  /** 菜单 term ID。 */
  id: number;
}

/** 菜单可写字段。 */
export interface MenuDataInput {
  /** 菜单名称。 */
  name?: string;
  /** 菜单别名。 */
  slug?: string;
  /** 菜单说明。 */
  description?: string;
  /** 分配给菜单的主题位置；更新时传空数组可清除该菜单的全部位置。 */
  locations?: string[];
  /** 是否自动把新建的顶级页面加入菜单。 */
  autoAdd?: boolean;
}

/** 菜单创建输入。 */
export interface MenuCreateInput {
  /** 要创建的菜单字段。 */
  data: MenuDataInput;
}

/** 菜单更新输入。 */
export interface MenuUpdateInput {
  /** 菜单 term ID。 */
  id: number;
  /** 仅包含要修改的菜单字段。 */
  data: MenuDataInput;
}

/** 菜单删除输入。 */
export interface MenuDeleteInput {
  /** 菜单 term ID。 */
  id: number;
  /** 菜单没有回收站，必须显式传 true 确认永久删除。 */
  force?: boolean;
}

/** WordPress 菜单项支持的来源类型。 */
export type MenuItemType = "custom" | "post_type" | "taxonomy" | "post_type_archive";

/** 菜单项可写字段。 */
export interface MenuItemDataInput {
  /** 菜单项所属菜单的 term ID。 */
  menuId?: number;
  /** 菜单项标题。 */
  title?: string;
  /** 菜单项来源类型。 */
  type?: MenuItemType;
  /** 自定义菜单项目标 URL。 */
  url?: string;
  /** 来源对象类型，例如 page、post 或 category。 */
  object?: string;
  /** 来源文章或分类的 ID。 */
  objectId?: number;
  /** 父菜单项 ID；0 表示顶级。 */
  parent?: number;
  /** 菜单内排序位置，从 1 开始。 */
  menuOrder?: number;
  /** 链接打开目标。 */
  target?: "" | "_blank";
  /** 链接元素的 CSS 类名。 */
  classes?: string[];
  /** 链接的 XFN 关系值。 */
  xfn?: string[];
  /** 菜单项说明。 */
  description?: string;
  /** 链接 title 属性文本。 */
  attrTitle?: string;
  /** 菜单项发布状态。 */
  status?: "publish" | "draft";
  /** 已注册并通过 REST 开放的菜单项 Meta。 */
  meta?: Record<string, unknown>;
}

/** 菜单项创建输入。 */
export interface MenuItemCreateInput {
  /** 要创建的菜单项字段。 */
  data: MenuItemDataInput;
}

/** 菜单项更新输入。 */
export interface MenuItemUpdateInput {
  /** 菜单项 post ID。 */
  id: number;
  /** 仅包含要修改的菜单项字段。 */
  data: MenuItemDataInput;
}

/** 菜单项删除输入。 */
export interface MenuItemDeleteInput {
  /** 菜单项 post ID。 */
  id: number;
  /** 是否跳过回收站并永久删除；默认 false。 */
  force?: boolean;
}

/** 菜单统一查询工具输入。 */
export interface MenuQueryInput extends Partial<MenuGetInput>, MenuListInput {
  /** 查询操作；list 返回菜单分页，get 返回单个菜单及其菜单项。 */
  operation: "list" | "get";
}

/** 菜单或菜单项统一创建工具输入。 */
export interface MenuCreateToolInput {
  /** true 操作菜单项，省略或 false 操作菜单。 */
  item?: boolean;
  /** 单条创建数据。 */
  data?: MenuDataInput | MenuItemDataInput;
  /** 批量创建对象数组 JSON 文件。 */
  jsonFile?: string;
}

/** 菜单或菜单项统一更新工具输入。 */
export interface MenuUpdateToolInput extends MenuCreateToolInput {
  /** 单条更新的菜单 term ID 或菜单项 post ID。 */
  id?: number;
}

/** 菜单或菜单项统一删除工具输入。 */
export interface MenuDeleteToolInput {
  /** true 操作菜单项，省略或 false 操作菜单。 */
  item?: boolean;
  /** 单条删除 ID。 */
  id?: number;
  /** 批量删除对象数组 JSON 文件。 */
  jsonFile?: string;
  /** 永久删除确认；菜单必须为 true，菜单项默认进入回收站。 */
  force?: boolean;
}

/** 菜单批量操作的单项结果。 */
export interface MenuBatchItemResult {
  /** 原始输入中的零基索引。 */
  index: number;
  /** 更新或删除目标 ID，创建成功后为新 ID。 */
  id?: number;
  /** 创建时可选的来源关联 ID。 */
  sourceId?: number;
  /** 当前记录是否成功。 */
  success: boolean | null;
  /** 未知或尚未执行时的执行状态。 */
  state?: "unknown" | "not_executed";
  /** 失败后的规范化错误。 */
  error?: WordPressBatchError;
}

/** 菜单批量操作汇总结果。 */
export interface MenuBatchResult {
  /** 实际操作的是菜单还是菜单项。 */
  item: boolean;
  /** 输入记录总数。 */
  total: number;
  /** 成功记录数。 */
  succeeded: number;
  /** 失败记录数。 */
  failed: number;
  /** 结果未知的记录数。 */
  unknown: number;
  /** 尚未执行的记录数。 */
  notExecuted: number;
  /** 结果未知时的恢复提示。 */
  recovery?: string;
  /** 与输入顺序一致的逐项结果。 */
  items: MenuBatchItemResult[];
}

/** WordPress 菜单列表的组合返回结果。 */
export interface MenuListResult {
  /** 当前分页的菜单及其完整菜单树。 */
  menus: MenuGetResult[];
  /** 菜单分页信息。 */
  pagination: Pagination;
  /** 当前主题注册的菜单位置及其已分配菜单 ID。 */
  locations?: unknown;
}

/** 单个菜单树，始终包含完整层级，不返回原始菜单项实体。 */
export interface MenuGetResult {
  /** 菜单定位信息，仅包含 ID、名称和主题位置。 */
  menu: Record<string, unknown>;
  /** 按同级顺序排列的完整菜单树。 */
  items: MenuTreeNode[];
}

/** 拒绝非布尔开关，避免直接调用领域函数时把字符串 false 当作真值。 */
function assertOptionalBoolean(value: unknown, field: string): void {
  if (value !== undefined && typeof value !== "boolean") throw new TypeError(`${field} must be a boolean.`);
}

/** 断言数值为正整数 ID。 */
function assertPositiveId(value: unknown, field: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new TypeError(`${field} must be a positive integer.`);
  }
}

/** 把未定义字段从对象中移除，同时保留空字符串、空数组、false 和 0。 */
function compactObject<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

/** 校验菜单分页参数。 */
function assertMenuPagination(input: MenuListInput): void {
  if (input.page !== undefined) assertPositiveId(input.page, "Menu page");
  if (input.perPage !== undefined && (!Number.isInteger(input.perPage) || input.perPage < 1 || input.perPage > 100)) {
    throw new TypeError("Menu perPage must be between 1 and 100.");
  }
}

/** 将 MCP 菜单字段映射为 WordPress 原生 REST 字段。 */
function buildMenuBody(data: MenuDataInput): Record<string, unknown> {
  return compactObject({
    name: data.name,
    slug: data.slug,
    description: data.description,
    locations: data.locations,
    auto_add: data.autoAdd,
  });
}

/** 将 MCP 菜单项字段映射为 WordPress 原生 REST 字段。 */
function buildMenuItemBody(data: MenuItemDataInput): Record<string, unknown> {
  return compactObject({
    menus: data.menuId,
    title: data.title,
    type: data.type,
    url: data.url,
    object: data.object,
    object_id: data.objectId,
    parent: data.parent,
    menu_order: data.menuOrder,
    target: data.target,
    classes: data.classes,
    xfn: data.xfn,
    description: data.description,
    attr_title: data.attrTitle,
    status: data.status,
    meta: data.meta,
  });
}

/** 校验新建菜单项的来源字段组合，提前返回比 WordPress 更清晰的错误。 */
function assertCreatableMenuItem(data: MenuItemDataInput): void {
  assertPositiveId(data.menuId, "Menu item menuId");
  const type = data.type ?? "custom";
  if (type === "custom") {
    if (typeof data.title !== "string" || data.title.trim() === "") {
      throw new TypeError("Custom menu items require a non-blank title.");
    }
    if (typeof data.url !== "string" || data.url.trim() === "") {
      throw new TypeError("Custom menu items require a non-blank url.");
    }
    return;
  }
  if (typeof data.object !== "string" || data.object.trim() === "") {
    throw new TypeError(`${type} menu items require a non-blank object.`);
  }
  if (type !== "post_type_archive") {
    assertPositiveId(data.objectId, "Menu item objectId");
  }
}

/** 批量 JSON 文件中的中性操作对象。 */
interface MenuBatchInputItem {
  /** 创建时可选来源 ID，更新和删除时为目标 ID。 */
  id?: number;
  /** 创建或更新的数据对象。 */
  data?: MenuDataInput | MenuItemDataInput;
}

/** 已准备好的菜单批量子请求。 */
interface PreparedMenuBatchEntry {
  /** 原始输入索引。 */
  index: number;
  /** 更新或删除目标 ID。 */
  id?: number;
  /** 创建时可选来源关联 ID。 */
  sourceId?: number;
  /** WordPress batch/v1 子请求。 */
  request: WordPressBatchRequest;
}

/** 拒绝 JSON 对象中当前格式未声明的字段。 */
function assertExactFields(value: JsonObject, allowed: ReadonlySet<string>, label: string): void {
  const unknown = Object.keys(value).filter((field) => !allowed.has(field));
  if (unknown.length > 0) throw new Error(`${label} contains unsupported fields: ${unknown.join(", ")}.`);
}

/** 校验字符串数组字段。 */
function assertOptionalStringArray(value: unknown, label: string): void {
  if (value !== undefined && (!Array.isArray(value) || value.some((item) => typeof item !== "string"))) {
    throw new Error(`${label} must be an array of strings.`);
  }
}

/** 校验批量菜单或菜单项 data 对象，并保留显式清空值。 */
function parseMenuBatchData(value: unknown, item: boolean, index: number): MenuDataInput | MenuItemDataInput {
  const label = `Menu batch item ${index + 1} data`;
  if (!isJsonObject(value)) throw new Error(`${label} must be a JSON object.`);
  const menuFields = new Set(["name", "slug", "description", "locations", "autoAdd"]);
  const itemFields = new Set([
    "menuId",
    "title",
    "type",
    "url",
    "object",
    "objectId",
    "parent",
    "menuOrder",
    "target",
    "classes",
    "xfn",
    "description",
    "attrTitle",
    "status",
    "meta",
  ]);
  assertExactFields(value, item ? itemFields : menuFields, label);
  if (!item) {
    for (const field of ["name", "slug", "description"] as const) {
      if (value[field] !== undefined && typeof value[field] !== "string")
        throw new Error(`${label}.${field} must be a string.`);
    }
    assertOptionalStringArray(value.locations, `${label}.locations`);
    if (value.autoAdd !== undefined && typeof value.autoAdd !== "boolean")
      throw new Error(`${label}.autoAdd must be a boolean.`);
    return value as MenuDataInput;
  }
  for (const field of ["title", "url", "object", "description", "attrTitle"] as const) {
    if (value[field] !== undefined && typeof value[field] !== "string")
      throw new Error(`${label}.${field} must be a string.`);
  }
  for (const field of ["menuId", "objectId", "parent", "menuOrder"] as const) {
    if (
      value[field] !== undefined &&
      (!Number.isSafeInteger(value[field]) ||
        (field === "parent" ? Number(value[field]) < 0 : Number(value[field]) <= 0))
    ) {
      throw new Error(`${label}.${field} must be ${field === "parent" ? "a non-negative" : "a positive"} integer.`);
    }
  }
  if (
    value.type !== undefined &&
    !["custom", "post_type", "taxonomy", "post_type_archive"].includes(String(value.type))
  )
    throw new Error(`${label}.type is invalid.`);
  if (value.target !== undefined && value.target !== "" && value.target !== "_blank")
    throw new Error(`${label}.target is invalid.`);
  if (value.status !== undefined && value.status !== "publish" && value.status !== "draft")
    throw new Error(`${label}.status is invalid.`);
  assertOptionalStringArray(value.classes, `${label}.classes`);
  assertOptionalStringArray(value.xfn, `${label}.xfn`);
  if (value.meta !== undefined && !isJsonObject(value.meta)) throw new Error(`${label}.meta must be a JSON object.`);
  return value as unknown as MenuItemDataInput;
}

/** 从对象数组 JSON 文件读取菜单批量操作输入。 */
async function readMenuBatchItems(
  jsonFile: string,
  item: boolean,
  operation: "create" | "update" | "delete",
): Promise<MenuBatchInputItem[]> {
  const values = await readJsonObjectArrayFile(jsonFile, {
    label: `Menu batch ${operation} JSON file`,
    maxBytes: MAX_MENU_JSON_BYTES,
    minItems: 1,
  });
  const seenIds = new Set<number>();
  return values.map((value, index) => {
    const label = `Menu batch ${operation} item ${index + 1}`;
    assertExactFields(value, operation === "delete" ? new Set(["id"]) : new Set(["id", "data"]), label);
    if (operation !== "create" || value.id !== undefined) assertPositiveId(value.id, `${label} id`);
    if (operation !== "create") {
      const id = value.id as number;
      if (seenIds.has(id)) throw new Error(`Duplicate menu batch id: ${id}.`);
      seenIds.add(id);
    }
    return {
      id: value.id as number | undefined,
      ...(operation === "delete" ? {} : { data: parseMenuBatchData(value.data, item, index) }),
    };
  });
}

/** 汇总菜单批量操作结果。 */
function summarizeMenuBatch(item: boolean, items: MenuBatchItemResult[]): MenuBatchResult {
  return {
    item,
    total: items.length,
    succeeded: items.filter((entry) => entry.success === true).length,
    failed: items.filter((entry) => entry.success === false).length,
    unknown: items.filter((entry) => entry.state === "unknown").length,
    notExecuted: items.filter((entry) => entry.state === "not_executed").length,
    ...(items.some((entry) => entry.state === "unknown")
      ? {
          recovery:
            "Unknown entries may have been applied; repeating them can duplicate effects. not_executed entries were not sent.",
        }
      : {}),
    items,
  };
}

/** 读取一页菜单及各自完整树；只有显式请求时读取主题位置目录。 */
export async function listMenus(client: WordPressClient, input: MenuListInput): Promise<MenuListResult> {
  assertMenuPagination(input);
  assertOptionalBoolean(input.includeLocations, "includeLocations");
  const menus = await client
    .request<Record<string, unknown>[]>({
      method: "GET",
      path: "wp/v2/menus",
      query: compactObject({
        search: input.search,
        page: input.page,
        per_page: input.perPage,
        _fields: "id,name,locations",
      }),
    })
    .then(toListResult);
  const trees: MenuGetResult[] = [];
  for (const menu of menus.items) {
    assertPositiveId(menu.id, "Menu id");
    trees.push({
      menu: projectResource(menu, ["id", "name", "locations"]),
      items: await readMenuTree(client, menu.id),
    });
  }
  const locations =
    input.includeLocations === true
      ? await client.request<Record<string, unknown>>({ method: "GET", path: "wp/v2/menu-locations" })
      : undefined;
  return {
    menus: trees,
    pagination: menus.pagination,
    ...(locations === undefined ? {} : { locations: locations.data }),
  };
}

/** 读取单个菜单和全部菜单项，统一返回精简树，不受 detail 模式影响。 */
export async function getMenu(client: WordPressClient, input: MenuGetInput): Promise<MenuGetResult> {
  assertPositiveId(input.id, "Menu id");
  const menu = await client
    .request<Record<string, unknown>>({
      method: "GET",
      path: `wp/v2/menus/${input.id}`,
      query: { context: "edit", _fields: "id,name,locations" },
    })
    .then((response) => response.data);
  return { menu: projectResource(menu, ["id", "name", "locations"]), items: await readMenuTree(client, input.id) };
}

/** 创建 WordPress 导航菜单。 */
export async function createMenu(client: WordPressClient, input: MenuCreateInput): Promise<unknown> {
  const body = buildMenuBody(input.data);
  if (typeof input.data.name !== "string" || input.data.name.trim() === "") {
    throw new TypeError("Menu creation requires a non-blank name.");
  }
  return client
    .request<unknown>({
      method: "POST",
      path: "wp/v2/menus",
      body,
    })
    .then((response) => response.data);
}

/** 更新 WordPress 导航菜单及其主题位置分配。 */
export async function updateMenu(client: WordPressClient, input: MenuUpdateInput): Promise<unknown> {
  assertPositiveId(input.id, "Menu id");
  const body = buildMenuBody(input.data);
  if (Object.keys(body).length === 0) throw new Error("No menu update fields were provided.");
  return client
    .request<unknown>({
      method: "POST",
      path: `wp/v2/menus/${input.id}`,
      body,
    })
    .then((response) => response.data);
}

/** 永久删除 WordPress 导航菜单。 */
export async function deleteMenu(client: WordPressClient, input: MenuDeleteInput): Promise<unknown> {
  assertPositiveId(input.id, "Menu id");
  if (input.force !== true) {
    throw new Error("Menus do not support trash; set force to true to confirm permanent deletion.");
  }
  return client
    .request<unknown>({
      method: "DELETE",
      path: `wp/v2/menus/${input.id}`,
      query: { force: true },
    })
    .then((response) => response.data);
}

/** 创建 WordPress 导航菜单项。 */
export async function createMenuItem(client: WordPressClient, input: MenuItemCreateInput): Promise<unknown> {
  assertCreatableMenuItem(input.data);
  return client
    .request<unknown>({
      method: "POST",
      path: "wp/v2/menu-items",
      body: buildMenuItemBody(input.data),
    })
    .then((response) => response.data);
}

/** 更新 WordPress 导航菜单项，并支持调整父级、顺序或所属菜单。 */
export async function updateMenuItem(client: WordPressClient, input: MenuItemUpdateInput): Promise<unknown> {
  assertPositiveId(input.id, "Menu item id");
  if (input.data.menuId !== undefined) assertPositiveId(input.data.menuId, "Menu item menuId");
  const body = buildMenuItemBody(input.data);
  if (Object.keys(body).length === 0) throw new Error("No menu item update fields were provided.");
  return client
    .request<unknown>({
      method: "POST",
      path: `wp/v2/menu-items/${input.id}`,
      body,
    })
    .then((response) => response.data);
}

/** 删除 WordPress 导航菜单项；可选择移入回收站或永久删除。 */
export async function deleteMenuItem(client: WordPressClient, input: MenuItemDeleteInput): Promise<unknown> {
  assertPositiveId(input.id, "Menu item id");
  return client
    .request<unknown>({
      method: "DELETE",
      path: `wp/v2/menu-items/${input.id}`,
      query: { force: input.force === true },
    })
    .then((response) => response.data);
}

/** 根据 operation 统一执行菜单列表或单条查询。 */
export async function queryMenus(
  client: WordPressClient,
  input: MenuQueryInput,
): Promise<MenuListResult | MenuGetResult> {
  for (const field of ["itemId", "includeItems", "allItems"]) {
    if (Object.hasOwn(input, field))
      throw new Error(`${field} is no longer supported; menu queries return complete trees.`);
  }
  if (input.operation === "list") {
    if (input.id !== undefined) {
      throw new Error("Menu list does not accept get-only fields.");
    }
    return listMenus(client, input);
  }
  if (input.operation === "get") {
    if (input.id === undefined) throw new Error("Menu get requires id.");
    if (
      input.search !== undefined ||
      input.includeLocations !== undefined ||
      input.page !== undefined ||
      input.perPage !== undefined
    )
      throw new Error(
        "Menu get does not accept search, includeLocations or pagination; it always returns a complete tree.",
      );
    return getMenu(client, input as MenuGetInput);
  }
  throw new TypeError("operation must be list or get.");
}

/** 准备菜单创建或更新批量子请求。 */
async function prepareMenuWriteBatch(
  input: MenuCreateToolInput | MenuUpdateToolInput,
  operation: "create" | "update",
): Promise<PreparedMenuBatchEntry[]> {
  const item = input.item === true;
  const values = await readMenuBatchItems(input.jsonFile as string, item, operation);
  const route = item ? "menu-items" : "menus";
  return values.map((value, index) => {
    const data = value.data as MenuDataInput | MenuItemDataInput;
    if (operation === "create") {
      if (item) assertCreatableMenuItem(data as MenuItemDataInput);
      else if (typeof (data as MenuDataInput).name !== "string" || (data as MenuDataInput).name!.trim() === "")
        throw new Error(`Menu batch create item ${index + 1} requires a non-blank name.`);
    } else if (item && (data as MenuItemDataInput).menuId !== undefined) {
      assertPositiveId((data as MenuItemDataInput).menuId, `Menu batch update item ${index + 1} menuId`);
    }
    const body = item ? buildMenuItemBody(data as MenuItemDataInput) : buildMenuBody(data as MenuDataInput);
    if (Object.keys(body).length === 0)
      throw new Error(`Menu batch ${operation} item ${index + 1} requires at least one field.`);
    const id = operation === "update" ? value.id : undefined;
    return {
      index,
      ...(operation === "create" ? { sourceId: value.id } : { id }),
      request: {
        method: "POST",
        path: `wp/v2/${route}${id === undefined ? "" : `/${id}`}`,
        query: { _fields: "id" },
        body,
      },
    };
  });
}

/** 执行菜单或菜单项批量创建或更新。 */
async function executeMenuWriteBatch(
  client: WordPressClient,
  input: MenuCreateToolInput | MenuUpdateToolInput,
  operation: "create" | "update",
): Promise<MenuBatchResult> {
  const entries = await prepareMenuWriteBatch(input, operation);
  const outcomes = await executeWordPressBatch(
    client,
    entries,
    `Menu batch ${operation}`,
    (body, entry) =>
      Number.isSafeInteger(body.id) && Number(body.id) > 0 && (entry.id === undefined || body.id === entry.id),
  );
  const results: MenuBatchItemResult[] = outcomes.map(({ entry, state, response }) => {
    const base = {
      index: entry.index,
      ...(entry.sourceId === undefined ? {} : { sourceId: entry.sourceId }),
      ...(entry.id === undefined ? {} : { id: entry.id }),
    };
    if (state === "succeeded")
      return { ...base, id: Number((response!.body as Record<string, unknown>).id), success: true };
    if (state === "failed")
      return {
        ...base,
        success: false,
        error: normalizeWordPressBatchError(response!, `WordPress menu batch ${operation} failed.`),
      };
    return { ...base, success: null, state };
  });
  return summarizeMenuBatch(input.item === true, results);
}

/** 根据 item 与 data/jsonFile 统一创建菜单或菜单项。 */
export async function createMenus(
  client: WordPressClient,
  input: MenuCreateToolInput,
): Promise<unknown | MenuBatchResult> {
  assertOptionalBoolean(input.item, "item");
  const hasSingle = input.data !== undefined;
  const hasBatch = input.jsonFile !== undefined;
  if (hasSingle === hasBatch)
    throw new Error("Provide data for one menu object or jsonFile for a batch, but not both.");
  if (hasBatch) return executeMenuWriteBatch(client, input, "create");
  return input.item === true
    ? createMenuItem(client, { data: input.data as MenuItemDataInput })
    : createMenu(client, { data: input.data as MenuDataInput });
}

/** 根据 item 与 id/data/jsonFile 统一更新菜单或菜单项。 */
export async function updateMenus(
  client: WordPressClient,
  input: MenuUpdateToolInput,
): Promise<unknown | MenuBatchResult> {
  assertOptionalBoolean(input.item, "item");
  const hasSingleField = input.id !== undefined || input.data !== undefined;
  const hasCompleteSingle = input.id !== undefined && input.data !== undefined;
  const hasBatch = input.jsonFile !== undefined;
  if (hasBatch ? hasSingleField : !hasCompleteSingle)
    throw new Error("Provide id and data for one menu object or jsonFile for a batch, but not both.");
  if (hasBatch) return executeMenuWriteBatch(client, input, "update");
  return input.item === true
    ? updateMenuItem(client, { id: input.id as number, data: input.data as MenuItemDataInput })
    : updateMenu(client, { id: input.id as number, data: input.data as MenuDataInput });
}

/** 批量删除菜单或菜单项。 */
async function batchDeleteMenus(
  client: WordPressClient,
  input: MenuDeleteToolInput & { jsonFile: string },
): Promise<MenuBatchResult> {
  const item = input.item === true;
  if (!item && input.force !== true)
    throw new Error("Menus do not support trash; set force to true to confirm permanent deletion.");
  const values = await readMenuBatchItems(input.jsonFile, item, "delete");
  const route = item ? "menu-items" : "menus";
  const force = item ? input.force === true : true;
  const entries: PreparedMenuBatchEntry[] = values.map((value, index) => ({
    index,
    id: value.id,
    request: {
      method: "DELETE",
      path: `wp/v2/${route}/${value.id}`,
      query: { force, _fields: "id,deleted,previous.id" },
      body: {},
    },
  }));
  const outcomes = await executeWordPressBatch(client, entries, "Menu batch delete", (body, entry) => {
    const previous = isJsonObject(body.previous) ? body.previous : {};
    return (body.id ?? previous.id) === entry.id && body.deleted !== false;
  });
  const results: MenuBatchItemResult[] = outcomes.map(({ entry, state, response }) => {
    const base = { index: entry.index, id: entry.id };
    if (state === "succeeded") return { ...base, success: true };
    if (state === "failed")
      return {
        ...base,
        success: false,
        error: normalizeWordPressBatchError(response!, "WordPress menu batch delete failed."),
      };
    return { ...base, success: null, state };
  });
  return summarizeMenuBatch(item, results);
}

/** 根据 item 与 id/jsonFile 统一删除菜单或菜单项。 */
export async function deleteMenus(
  client: WordPressClient,
  input: MenuDeleteToolInput,
): Promise<unknown | MenuBatchResult> {
  assertOptionalBoolean(input.item, "item");
  const hasSingle = input.id !== undefined;
  const hasBatch = input.jsonFile !== undefined;
  if (hasSingle === hasBatch) throw new Error("Provide exactly one of id or jsonFile for menu deletion.");
  if (hasBatch) return batchDeleteMenus(client, input as MenuDeleteToolInput & { jsonFile: string });
  return input.item === true
    ? deleteMenuItem(client, { id: input.id as number, force: input.force })
    : deleteMenu(client, { id: input.id as number, force: input.force });
}
