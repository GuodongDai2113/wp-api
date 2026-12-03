import { normalizeConnectionSiteUrl } from "../../connections/registry.js";
import { randomUUID } from "node:crypto";
import { stat, mkdir, realpath } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { buildElementorMeta, createElementorRevision, readElementorDataFromEntity, type ElementorElement } from "./document.js";
import type { WordPressClient } from "../../core/index.js";
import { readBoundedJsonFileWithMetadata, writeJsonFileAtomically } from "../support/files/json.js";

/** 单个交换文件默认限制为 10 MiB。 */
export const DEFAULT_MAX_ELEMENTOR_DATA_BYTES = 10 * 1024 * 1024;
/** 本地校验能力说明；不把部分内置语义校验误报为站点完整验证。 */
const ELEMENTOR_VALIDATION_SCOPE = {
  /** 当前仅执行部分语义校验。 */
  status: "partial" as const,
  /** 尚未核验目标站点的控件字段定义。 */
  settings_schema_verified: false,
  /** 尚未核验目标站点的组件注册表。 */
  widget_registry_verified: false,
  /** 尚未通过编辑器或前端验证渲染。 */
  rendering_verified: false,
  /** 提示成功回执的验证边界。 */
  message: "Core element invariants checked. Widget availability, custom nesting and settings keys/types require the target Elementor controls; rendering is not verified."
};

/** 站点查询与 JSON 文件传输工具名称。 */
export type ElementorToolName = "wp_elementor_kit_query" | "wp_elementor_pull" | "wp_elementor_push";
/** 工具使用的驼峰命名输入参数。 */
export type ElementorToolInput = Record<string, unknown>;
/** 文件传输运行上下文。 */
export interface ElementorWorkflowOptions {
  /** 实际连接的站点地址。 */
  siteUrl?: string;
  /** 业务项目根目录；省略时使用进程启动工作目录。 */
  projectDirectory?: string;
  /** 文件及内容大小上限。 */
  maxDataBytes?: number;
}
/** 完整 Elementor 0.4 模板。 */
interface ElementorTemplate {
  /** 模板标题。 */
  title: string;
  /** 模板类型。 */
  type: string;
  /** 固定的模板格式版本。 */
  version: "0.4";
  /** 页面级原始设置。 */
  page_settings: Record<string, unknown> | [];
  /** 根元素数组。 */
  content: ElementorElement[];
}
/** 页面最多允许的元素数量。 */
const MAX_ELEMENTOR_ELEMENT_COUNT = 10000;
/** 根节点计为一层，最多允许 64 层后代。 */
const MAX_ELEMENTOR_TREE_DEPTH = 65;
/** JSON 最大嵌套深度。 */
const MAX_ELEMENTOR_JSON_DEPTH = 160;
/** REST 转义外壳的额外容量。 */
const ELEMENTOR_ENVELOPE_OVERHEAD_BYTES = 1024 * 1024;
/** 当前站点活动 Kit 的原始存储设置，不补充 Elementor 默认值。 */
export interface ElementorKitPayload {
  /** 活动 Kit 对应的模板库文章 ID。 */
  kit_id: number;
  /** 从文章元数据读取的完整设置。 */
  settings: Record<string, unknown>;
}

/** 先查询活动 Kit ID，再以编辑上下文读取其私有设置元数据；全程只读。 */
export async function queryElementorKit(client: WordPressClient): Promise<ElementorKitPayload> {
  const active = await client.request<unknown>({
    /** Elementor 提供的活动 Kit 选项读取路由。 */
    path: "elementor/v1/settings/elementor_active_kit",
    /** 查询不会修改站点设置。 */
    method: "GET"
  });
  // Elementor 的真实接口使用 success/data 包装；同时保留直接返回选项值的兼容性。
  if (isRecord(active.data) && active.data.success === false) {
    throw new Error("Elementor active kit query reported an unsuccessful response.");
  }
  const payload = isRecord(active.data) && active.data.success === true ? active.data.data : active.data;
  const value = isRecord(payload) ? payload.value ?? payload.elementor_active_kit : payload;
  const kitId = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof kitId !== "number" || !Number.isSafeInteger(kitId) || kitId <= 0) {
    throw new Error("Elementor active kit response must contain a positive integer kit ID.");
  }
  const result = await client.request<unknown>({
    /** Kit 存储于 Elementor 模板库文章中。 */
    path: `wp/v2/elementor_library/${kitId}`,
    /** 仅获取当前保存的数据。 */
    method: "GET",
    /** 编辑上下文允许认证用户读取已暴露的私有元数据。 */
    query: { context: "edit", _fields: "id,meta._elementor_page_settings" }
  });
  const entity = result.data;
  if (!isRecord(entity) || !isRecord(entity.meta) || !Object.hasOwn(entity.meta, "_elementor_page_settings")) {
    throw new Error("Elementor _elementor_page_settings is not exposed by the WordPress REST response; register this private meta with show_in_rest before querying kit settings.");
  }
  const settings = entity.meta._elementor_page_settings;
  // PHP 的空关联数组可能编码成 []，将其规范化为空设置对象。
  if (Array.isArray(settings) && settings.length === 0) return { kit_id: kitId, settings: {} };
  if (!isRecord(settings)) throw new Error("Elementor _elementor_page_settings must contain a settings object.");
  return { kit_id: kitId, settings };
}

/** Elementor 工具支持的 WordPress 内容类型。 */
export type ElementorPostType = "page" | "elementor_library";

/** Elementor 内容类型对应的 WordPress REST route。 */
const ELEMENTOR_POST_TYPE_ROUTES: Readonly<Record<ElementorPostType, string>> = Object.freeze({
  /** WordPress 标准页面的 REST route。 */
  page: "pages",
  /** Elementor 模板库内容的 REST route。 */
  elementor_library: "elementor_library"
});

/** Elementor Core 提供的全站缓存清理 REST 路径。 */
const ELEMENTOR_CACHE_API_PATH = "elementor/v1/cache";

/** 待校验 Elementor 元素及其所在树深度。 */
interface PendingElementValidation {
  /** 尚未校验的元素节点。 */
  element: unknown;
  /** 当前节点在元素父子树中的层级，根元素为 1。 */
  depth: number;
}

/** 待校验 JSON 值及其对象或数组嵌套深度。 */
interface PendingJsonValidation {
  /** 尚未校验的 JSON 值。 */
  value: unknown;
  /** 当前值所在的对象或数组嵌套深度。 */
  depth: number;
}

/** 已完成校验的 Elementor 树统计。 */
interface ValidatedElementorTree {
  /** 完整 Elementor 元素树。 */
  data: ElementorElement[];
  /** 递归元素数量。 */
  elementsCount: number;
  /** 紧凑 JSON UTF-8 字节数。 */
  dataBytes: number;
}

/** 判断未知值是否为非数组对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 规范化 Elementor data 字节上限。 */
function normalizeMaxDataBytes(value: number | undefined): number {
  const normalized = value ?? DEFAULT_MAX_ELEMENTOR_DATA_BYTES;
  if (!Number.isSafeInteger(normalized) || normalized <= 0) {
    throw new TypeError("Elementor maxDataBytes must be a positive safe integer.");
  }
  return normalized;
}

/** 计算包含 REST 转义或本地缩进开销的安全外层字节上限。 */
function calculateEnvelopeLimit(maxDataBytes: number): number {
  const limit = maxDataBytes * 2 + ELEMENTOR_ENVELOPE_OVERHEAD_BYTES;
  if (!Number.isSafeInteger(limit)) {
    throw new TypeError("Elementor maxDataBytes is too large to derive a safe envelope limit.");
  }
  return limit;
}

/** 从工具输入读取正整数内容 ID。 */
function readPostId(input: ElementorToolInput): number {
  const postId = input.postId;
  if (typeof postId !== "number" || !Number.isSafeInteger(postId) || postId <= 0) {
    throw new Error("postId must be a positive integer.");
  }
  return postId;
}

/** 从工具输入读取 Elementor 内容类型，省略时保持原有页面行为。 */
function readPostType(input: ElementorToolInput): ElementorPostType {
  const postType = input.postType ?? "page";
  if (postType !== "page" && postType !== "elementor_library") {
    throw new Error("postType must be page or elementor_library.");
  }
  return postType;
}

/** 返回 Elementor 内容类型使用的 WordPress REST route。 */
function getElementorPostRoute(postType: ElementorPostType): string {
  return ELEMENTOR_POST_TYPE_ROUTES[postType];
}

/** 确保需要远端访问的 Elementor 工具已经解析 WordPress client。 */
function requireElementorClient(client: WordPressClient | undefined, toolName: ElementorToolName): WordPressClient {
  if (!client) {
    throw new Error(`${toolName} requires a WordPress client.`);
  }
  return client;
}

/** 从工具输入读取必填非空字符串。 */
function readRequiredString(input: ElementorToolInput, fieldName: string): string {
  const value = input[fieldName];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${fieldName} must be a non-blank string.`);
  }
  return value;
}

/** 从工具输入读取可选非空字符串。 */
function readOptionalString(input: ElementorToolInput, fieldName: string): string | undefined {
  const value = input[fieldName];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${fieldName} must be a non-blank string when provided.`);
  }
  return value;
}

/** 迭代校验未知值可安全序列化为有界 JSON，并返回紧凑字节数。 */
function assertBoundedJsonValue(value: unknown, label: string, maxDataBytes: number): number {
  const pending: PendingJsonValidation[] = [{ value, depth: 0 }];
  const visited = new WeakSet<object>();
  while (pending.length > 0) {
    const current = pending.pop() as PendingJsonValidation;
    const candidate = current.value;
    if (candidate === null || typeof candidate === "string" || typeof candidate === "boolean") {
      continue;
    }
    if (typeof candidate === "number") {
      if (!Number.isFinite(candidate)) {
        throw new Error(`${label} must not contain non-finite numbers.`);
      }
      continue;
    }
    if (typeof candidate !== "object") {
      throw new Error(`${label} must contain only JSON-compatible values.`);
    }
    if (current.depth >= MAX_ELEMENTOR_JSON_DEPTH) {
      throw new Error(`${label} exceeds the maximum JSON depth of ${MAX_ELEMENTOR_JSON_DEPTH}.`);
    }
    if (visited.has(candidate)) {
      throw new Error(`${label} must not contain cyclic or shared object references.`);
    }
    visited.add(candidate);
    if (Object.keys(candidate).some((key) => ["__proto__", "prototype", "constructor"].includes(key))) {
      throw new Error(`${label} contains an unsafe JSON key.`);
    }
    const entries = Array.isArray(candidate)
      ? candidate
      : Object.values(candidate as Record<string, unknown>);
    for (const entry of entries) {
      pending.push({ value: entry, depth: current.depth + 1 });
    }
  }
  const serialized = JSON.stringify(value);
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes > maxDataBytes) {
    throw new Error(`${label} exceeds the maximum size of ${maxDataBytes} bytes.`);
  }
  return bytes;
}

/** 校验元素节点的必填形状以及可选字段类型。 */
function assertElementShape(element: unknown): asserts element is ElementorElement {
  if (!isRecord(element)) {
    throw new Error("Each Elementor element must be an object.");
  }
  if (typeof element.id !== "string" || element.id.trim().length === 0) {
    throw new Error("Each Elementor element must have a non-empty string id.");
  }
  if (typeof element.elType !== "string" || element.elType.length === 0) {
    throw new Error("Each Elementor element must have a non-empty string elType.");
  }
  if (!isRecord(element.settings) && !Array.isArray(element.settings)) {
    throw new Error("Each Elementor element must have a settings object or an empty array.");
  }
  if (Array.isArray(element.settings) && element.settings.length > 0) {
    throw new Error("Elementor settings arrays must be empty; configured settings must use an object.");
  }
  if (!Array.isArray(element.elements)) {
    throw new Error("Each Elementor element must have an elements array.");
  }
  if (element.widgetType !== undefined && element.widgetType !== null && typeof element.widgetType !== "string") {
    throw new Error("Elementor widgetType must be a string or null when provided.");
  }
  if (element.isInner !== undefined && typeof element.isInner !== "boolean") {
    throw new Error("Elementor isInner must be a boolean when provided.");
  }
  if (!["section", "column", "container", "widget"].includes(element.elType)) {
    throw new Error(`Unsupported Elementor elType: ${element.elType}. Supported: section, column, container, widget.`);
  }
  if (element.elType === "widget") {
    if (typeof element.widgetType !== "string" || element.widgetType.trim() === "") {
      throw new Error("Elementor widget elements require a non-blank widgetType.");
    }
    // 只限制确定为叶节点的内置组件，允许嵌套组件及第三方组件保留子树。
    if (["heading", "image", "button", "text-editor", "html", "spacer", "divider"].includes(element.widgetType)
      && element.elements.length > 0) {
      throw new Error(`Elementor ${element.widgetType} widget cannot contain child elements.`);
    }
  } else if (element.widgetType !== undefined && element.widgetType !== null) {
    throw new Error("Only Elementor widget elements may declare widgetType.");
  }
}

/** 迭代校验元素树形状、总数量、父子深度和紧凑 JSON 大小。 */
function validateElementorTree(data: unknown, maxDataBytes: number): ValidatedElementorTree {
  if (!Array.isArray(data)) {
    throw new Error("Elementor data must be an array.");
  }
  const pending: PendingElementValidation[] = data.map((element) => ({ element, depth: 1 }));
  const elementIds = new Set<string>();
  let elementsCount = 0;
  while (pending.length > 0) {
    const current = pending.pop() as PendingElementValidation;
    if (current.depth > MAX_ELEMENTOR_TREE_DEPTH) {
      throw new Error(`Elementor data exceeds the maximum tree depth of ${MAX_ELEMENTOR_TREE_DEPTH}.`);
    }
    assertElementShape(current.element);
    if (elementIds.has(current.element.id)) {
      throw new Error(`Elementor data contains a duplicate element ID: ${current.element.id}`);
    }
    elementIds.add(current.element.id);
    elementsCount += 1;
    if (elementsCount > MAX_ELEMENTOR_ELEMENT_COUNT) {
      throw new Error(`Elementor data exceeds the maximum element count of ${MAX_ELEMENTOR_ELEMENT_COUNT}.`);
    }
    for (const child of current.element.elements) {
      pending.push({ element: child, depth: current.depth + 1 });
    }
  }
  return {
    data: data as ElementorElement[],
    elementsCount,
    dataBytes: assertBoundedJsonValue(data, "Elementor data", maxDataBytes)
  };
}


/** 校验页面设置，保留官方空数组表达。 */
function readPageSettings(value: unknown): Record<string, unknown> | [] {
  if (isRecord(value) || (Array.isArray(value) && value.length === 0)) return value as Record<string, unknown> | [];
  throw new Error("Elementor page_settings must be an object or an empty array; expose _elementor_page_settings through REST.");
}

/** 校验完整模板，保留未知扩展字段且拒绝旧的私有文件封装。 */
function validateTemplate(value: unknown, maxBytes: number): ElementorTemplate {
  assertBoundedJsonValue(value, "Elementor template", maxBytes);
  if (!isRecord(value) || value.version !== "0.4" || typeof value.title !== "string" || !value.title.length
    || typeof value.type !== "string" || !value.type.length) throw new Error("Expected an Elementor 0.4 template with title, type, version, page_settings and content.");
  readPageSettings(value.page_settings);
  validateElementorTree(value.content, maxBytes);
  return value as unknown as ElementorTemplate;
}

/** 读取编辑上下文中的完整远端实体，保留标题和页面设置。 */
async function readEntity(client: WordPressClient, postType: ElementorPostType, postId: number, maxBytes: number) {
  const result = await client.request<unknown>({
    /** 对应内容类型的原生 REST 路由。 */
    path: `wp/v2/${getElementorPostRoute(postType)}/${postId}`,
    /** 只读请求。 */
    method: "GET",
    /** 获取原始标题与 Elementor 元数据。 */
    query: { context: "edit", _fields: "id,title,meta" },
    /** 为 REST 转义预留额外空间。 */
    maxResponseBytes: calculateEnvelopeLimit(maxBytes)
  });
  if (!isRecord(result.data)) throw new Error("Invalid WordPress entity.");
  return result.data;
}

/** 使用项目已有的 .agents 目录，否则使用项目根目录，按需选择交换目录。 */
export async function exchangeDirectory(projectDirectory = process.cwd()): Promise<string> {
  const agents = resolve(projectDirectory, ".agents");
  try {
    if ((await stat(agents)).isDirectory()) return resolve(agents, "elementor-page");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return resolve(projectDirectory, "elementor-page");
}

/** 解析当前交换目录中的 JSON 文件，拒绝目录穿越、子目录和文件链接逃逸。 */
async function resolveExchangeFile(file: string, projectDirectory: string | undefined, existing: boolean): Promise<string> {
  const directory = await exchangeDirectory(projectDirectory);
  await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  const candidate = resolve(directory, file);
  if (await realpath(dirname(candidate)) !== root || !candidate.toLowerCase().endsWith(".json")) {
    throw new Error("Elementor file must be a JSON file directly inside the current elementor-page exchange directory.");
  }
  const target = existing ? await realpath(candidate) : resolve(root, file);
  if (dirname(target) !== root) throw new Error("Elementor file must stay inside the current exchange directory.");
  return target;
}

/** 将远端页面导出为完整模板或未二次编码的元素数组，默认排他创建文件。 */
export async function pullElementorPage(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  const siteUrl = requireWorkflowSiteUrl(options);
  const postType = readPostType(input);
  const postId = readPostId(input);
  const maxBytes = normalizeMaxDataBytes(options.maxDataBytes);
  const format = input.format ?? "template";
  if (format !== "template" && format !== "data") throw new Error("format must be template or data.");
  const filename = readOptionalString(input, "filename") ?? `elementor-${postId}-${randomUUID()}.json`;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.json$/.test(filename)) throw new Error("filename must be a simple .json filename.");
  if (input.outputFile !== undefined || input.overwrite !== undefined) throw new Error("Use filename to export into the project elementor-page exchange directory; outputFile and overwrite are not supported.");
  const outputFile = await resolveExchangeFile(filename, options.projectDirectory, false);
  if (!outputFile.toLowerCase().endsWith(".json")) throw new Error("outputFile must be a .json file.");
  const entity = await readEntity(client, postType, postId, maxBytes);
  const tree = validateElementorTree(readElementorDataFromEntity(entity), maxBytes);
  const meta = isRecord(entity.meta) ? entity.meta : {};
  const title = isRecord(entity.title) ? entity.title.raw ?? entity.title.rendered : entity.title;
  const value = format === "data" ? tree.data : validateTemplate({
    /** 优先使用未经 HTML 渲染的标题。 */
    title: typeof title === "string" && title.length ? title : "Untitled",
    /** 普通页面使用 page，模板库保留其类型。 */
    type: postType === "page" ? "page" : meta._elementor_template_type || "page",
    /** 官方模板 JSON 版本。 */
    version: "0.4",
    /** 缺少设置时拒绝完整模板导出，避免静默丢失数据。 */
    page_settings: readPageSettings(meta._elementor_page_settings),
    /** 完整元素树。 */
    content: tree.data
  }, maxBytes);
  if (Buffer.byteLength(JSON.stringify(value, null, 2) + "\n") > maxBytes) throw new Error("Formatted Elementor JSON exceeds the maximum size.");
  const saved = await writeJsonFileAtomically({ outputFile, value, label: "Elementor pull" });
  return { pulled: true, validation: ELEMENTOR_VALIDATION_SCOPE, file: saved.filePath, bytes: saved.bytes, sha256: saved.sha256, format,
    site_url: siteUrl, post_type: postType, post_id: postId, elements_count: tree.elementsCount };
}

/** 上传 JSON 文件到明确指定的页面；模板同步标题、类型和页面设置，数组仅同步元素树，不改写输入文件。 */
export async function pushElementorPage(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  const siteUrl = requireWorkflowSiteUrl(options);
  const postType = readPostType(input);
  const postId = readPostId(input);
  const file = await resolveExchangeFile(readRequiredString(input, "file"), options.projectDirectory, true);
  if (!file.toLowerCase().endsWith(".json")) throw new Error("file must be a .json file.");
  const maxBytes = normalizeMaxDataBytes(options.maxDataBytes);
  const loaded = await readBoundedJsonFileWithMetadata(file, { maxBytes, label: "Elementor JSON" });
  const template = Array.isArray(loaded.value) ? undefined : validateTemplate(loaded.value, maxBytes);
  const tree = validateElementorTree(template ? template.content : loaded.value, maxBytes);
  const body: { meta: Record<string, unknown>; title?: string } = buildElementorMeta(tree.data,
    postType === "page" ? { templateType: "wp-page" } : template ? { templateType: template.type } : {});
  if (template) {
    body.title = template.title;
    body.meta._elementor_page_settings = template.page_settings;
  }
  const current = await readEntity(client, postType, postId, maxBytes);
  const before = createElementorRevision(validateElementorTree(readElementorDataFromEntity(current), maxBytes).data);
  const desired = createElementorRevision(tree.data);
  await client.request<unknown>({
    /** 将全部内容写入所选页面或模板库。 */
    path: `wp/v2/${getElementorPostRoute(postType)}/${postId}`,
    /** 原生 REST 更新。 */
    method: "POST",
    /** 包含树和模板的页面级字段。 */
    body,
    /** 限制保存响应体积。 */
    maxResponseBytes: calculateEnvelopeLimit(maxBytes)
  });
  const persisted = await readEntity(client, postType, postId, maxBytes);
  if (createElementorRevision(readElementorDataFromEntity(persisted)) !== desired) throw new Error("WordPress did not persist the requested Elementor content data.");
  if (template) {
    const meta = isRecord(persisted.meta) ? persisted.meta : {};
    const title = isRecord(persisted.title) ? persisted.title.raw : persisted.title;
    const settings = readPageSettings(meta._elementor_page_settings);
    if (!isDeepStrictEqual(Array.isArray(settings) ? {} : settings, Array.isArray(template.page_settings) ? {} : template.page_settings)
      || title !== template.title || meta._elementor_template_type !== body.meta._elementor_template_type) {
      throw new Error("WordPress did not persist the requested Elementor template settings, title or type.");
    }
  }
  try {
    await client.request({ path: ELEMENTOR_CACHE_API_PATH, method: "DELETE" });
  } catch (error) {
    throw new Error(`Elementor content was saved, but cache refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { pushed: true, validation: ELEMENTOR_VALIDATION_SCOPE, remote_updated: true, cache_refreshed: true, file, bytes: loaded.bytes, sha256: loaded.sha256,
    site_url: siteUrl, post_type: postType, post_id: postId, elements_count: tree.elementsCount,
    revision_before: before, revision_after: desired, match: true };
}

/** 将已注册的 Elementor 工具分派到站点操作。 */
export async function executeElementorTool(toolName: ElementorToolName, client: WordPressClient | undefined, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  const remote = requireElementorClient(client, toolName);
  switch (toolName) {
    case "wp_elementor_kit_query": return queryElementorKit(remote);
    case "wp_elementor_pull": return pullElementorPage(remote, input, options);
    case "wp_elementor_push": return pushElementorPage(remote, input, options);
    default: throw new Error(`Unknown Elementor MCP tool: ${String(toolName)}`);
  }
}
/** 远端文档操作必须显式提供实际连接站点，避免跨站推送。 */
function requireWorkflowSiteUrl(options: ElementorWorkflowOptions): string {
  if (!options.siteUrl) throw new Error("Elementor remote operations require a connection site URL.");
  return normalizeConnectionSiteUrl(options.siteUrl);
}
