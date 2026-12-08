import { normalizeConnectionSiteUrl } from "../../connections/registry.js";
import { randomUUID } from "node:crypto";
import { stat, mkdir, realpath } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { buildElementorMeta, createElementorRevision, readElementorDataFromEntity, type ElementorElement } from "./document.js";
import { HttpError, type WordPressClient } from "../../core/index.js";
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
  message: "JSON structure checked; push additionally checks known classic element invariants. Atomic and extension types are not verified against the site registry. Widget availability, custom nesting and settings keys/types require the target Elementor controls; rendering is not verified."
};

/** 站点查询与 JSON 文件传输工具名称。 */
export type ElementorToolName = "wp_elementor_kit_query" | "wp_elementor_pull" | "wp_elementor_push" | "wp_elementor_create" | "wp_elementor_cache_refresh" | "wp_elementor_settings";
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
function assertElementShape(element: unknown, preserveUnknown = false): asserts element is ElementorElement {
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
  if (preserveUnknown) return;
  if (!["section", "column", "container", "widget"].includes(element.elType) && !/^e-[a-z0-9-]+$/.test(element.elType)) {
    throw new Error(`Unsupported Elementor elType: ${element.elType}. Supported: section, column, container, widget and e-* atomic elements.`);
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
function validateElementorTree(data: unknown, maxDataBytes: number, preserveUnknown = false): ValidatedElementorTree {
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
    assertElementShape(current.element, preserveUnknown);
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
function validateTemplate(value: unknown, maxBytes: number, preserveUnknown = false): ElementorTemplate {
  assertBoundedJsonValue(value, "Elementor template", maxBytes);
  if (!isRecord(value) || value.version !== "0.4" || typeof value.title !== "string" || !value.title.length
    || typeof value.type !== "string" || !value.type.length) throw new Error("Expected an Elementor 0.4 template with title, type, version, page_settings and content.");
  readPageSettings(value.page_settings);
  validateElementorTree(value.content, maxBytes, preserveUnknown);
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
    query: { context: "edit", _fields: "id,title,status,meta._elementor_data,meta._elementor_edit_mode,meta._elementor_template_type,meta._elementor_page_settings,meta._elementor_conditions" },
    /** 为 REST 转义预留额外空间。 */
    maxResponseBytes: calculateEnvelopeLimit(maxBytes)
  });
  if (!isRecord(result.data)) throw new Error("Invalid WordPress entity.");
  return result.data;
}

/** 区分未启用 Elementor 和 REST 字段未开放，拒绝将普通页面隐式转换为空 Elementor 页面。 */
function assertElementorEnabled(entity: unknown): void {
  const meta = isRecord(entity) && isRecord(entity.meta) ? entity.meta : {};
  if (!Object.hasOwn(meta, "_elementor_edit_mode")) {
    throw new Error("Elementor edit mode is not exposed. Check Elementor activation, post-type support and REST edit permissions.");
  }
  if (meta._elementor_edit_mode !== "builder") {
    throw new Error("The target is not enabled for Elementor. Initialize it with Elementor before pulling or pushing content.");
  }
}

/** 对比本次写入的全部字段，空设置数组按空对象比较，未提交的设置不参与覆盖判断。 */
function matchesElementorWrite(entity: unknown, body: { meta: Record<string, unknown>; title?: string }, desired: string): boolean {
  if (!isRecord(entity) || !isRecord(entity.meta)) return false;
  if (createElementorRevision(readElementorDataFromEntity(entity)) !== desired) return false;
  for (const [key, value] of Object.entries(body.meta)) {
    if (key === "_elementor_data") continue;
    const actual = entity.meta[key];
    const normalized = key === "_elementor_page_settings" && Array.isArray(actual) && actual.length === 0 ? {} : actual;
    if (!isDeepStrictEqual(normalized, value)) return false;
  }
  const title = isRecord(entity.title) ? entity.title.raw : entity.title;
  return body.title === undefined || title === body.title;
}

/** 使用项目已有的 .agents 目录，否则使用项目根目录，按需选择交换目录。 */
export async function exchangeDirectory(projectDirectory = process.env.WP_API_PROJECT_DIR || process.cwd(), folder: "elementor-page" | "elementor-log" = "elementor-page"): Promise<string> {
  const agents = resolve(projectDirectory, ".agents");
  try {
    if ((await stat(agents)).isDirectory()) return resolve(agents, folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return resolve(projectDirectory, folder);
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
async function pullElementorPageOperation(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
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
  assertElementorEnabled(entity);
  const tree = validateElementorTree(readElementorDataFromEntity(entity), maxBytes, true);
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
  }, maxBytes, true);
  if (Buffer.byteLength(JSON.stringify(value, null, 2) + "\n") > maxBytes) throw new Error("Formatted Elementor JSON exceeds the maximum size.");
  const saved = await writeJsonFileAtomically({ outputFile, value, label: "Elementor pull" });
  return { pulled: true, validation: ELEMENTOR_VALIDATION_SCOPE, file: saved.filePath, bytes: saved.bytes, sha256: saved.sha256, format,
    site_url: siteUrl, post_type: postType, post_id: postId, template_type: meta._elementor_template_type,
    conditions: meta._elementor_conditions, elements_count: tree.elementsCount };
}

/** 上传 JSON 文件到明确指定的页面；模板同步标题、类型和页面设置，数组仅同步元素树，不改写输入文件。 */
async function pushElementorPageOperation(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  const siteUrl = requireWorkflowSiteUrl(options);
  const postType = readPostType(input);
  const postId = readPostId(input);
  const file = await resolveExchangeFile(readRequiredString(input, "file"), options.projectDirectory, true);
  if (!file.toLowerCase().endsWith(".json")) throw new Error("file must be a .json file.");
  const maxBytes = normalizeMaxDataBytes(options.maxDataBytes);
  const loaded = await readBoundedJsonFileWithMetadata(file, { maxBytes, label: "Elementor JSON" });
  const template = Array.isArray(loaded.value) ? undefined : validateTemplate(loaded.value, maxBytes);
  const tree = validateElementorTree(template ? template.content : loaded.value, maxBytes);
  const configuration = readDocumentConfiguration(input, postType);
  const body: { meta: Record<string, unknown>; title?: string } = buildElementorMeta(tree.data,
    configuration.templateType ? { templateType: configuration.templateType } : {});
  if (configuration.conditions !== undefined) body.meta._elementor_conditions = configuration.conditions;
  if (template) {
    body.title = template.title;
    body.meta._elementor_page_settings = Array.isArray(template.page_settings) ? {} : template.page_settings;
  }
  const current = await readEntity(client, postType, postId, maxBytes);
  assertElementorEnabled(current);
  // 模板用途由 wp-api 的参数或远端已有类型决定，不采用 Builder 文件中的 type。
  if (!configuration.templateType && postType === "elementor_library") {
    const currentType = isRecord(current.meta) ? current.meta._elementor_template_type : undefined;
    if (typeof currentType !== "string" || !currentType) throw new Error("Library target has no template type; provide templateType.");
    body.meta._elementor_template_type = currentType;
  }
  if (configuration.conditions !== undefined && (!isRecord(current.meta) || !Object.hasOwn(current.meta, "_elementor_conditions"))) {
    throw new Error("Display conditions are not exposed by this site; check Elementor Pro and REST permissions.");
  }
  const before = createElementorRevision(validateElementorTree(readElementorDataFromEntity(current), maxBytes, true).data);
  const desired = createElementorRevision(tree.data);
  const receipt = { file, bytes: loaded.bytes, sha256: loaded.sha256, site_url: siteUrl, post_type: postType,
    post_id: postId, template_type: body.meta._elementor_template_type, elements_count: tree.elementsCount, revision_before: before, validation: ELEMENTOR_VALIDATION_SCOPE,
    ...(configuration.conditions === undefined ? {} : { conditions: configuration.conditions, display_conditions_verified: false }) };
  let saveReceipt: ElementorSaveReceipt;
  try {
    saveReceipt = await saveElementorDocument(client, postType, postId, body, maxBytes);
  } catch (error) {
    if (error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
    return { ...receipt, pushed: false, remote_updated: null, verification: "unknown", cache_refreshed: false,
      match: false, stage: "write_unknown", error: error instanceof Error ? error.message : String(error),
      recovery: "Write outcome is unknown; remote content may already have changed." };
  }
  try {
    const persisted = await readEntity(client, postType, postId, maxBytes);
    if (!matchesElementorWrite(persisted, body, desired)) {
      throw new Error("Saved content, edit mode, template type, title or page settings differ from the requested values.");
    }
  } catch (error) {
    return { ...receipt, ...saveReceipt, pushed: false, remote_updated: null, write_accepted: true, verification: "failed", cache_refreshed: false,
      match: false, stage: "verification", error: error instanceof Error ? error.message : String(error),
      recovery: "The write was accepted, but remote verification failed." };
  }
  try {
    const cache = await client.request<unknown>({ path: ELEMENTOR_CACHE_API_PATH, method: "DELETE" });
    if (cache.data === false || (isRecord(cache.data) && cache.data.success === false)) throw new Error("Cache endpoint reported failure.");
  } catch (error) {
    return { ...receipt, ...saveReceipt, pushed: true, remote_updated: true, verification: "passed", cache_refreshed: false,
      revision_after: desired, match: true, stage: "cache", error: error instanceof Error ? error.message : String(error),
      recovery: "Content is saved and verified; cache refresh failed." };
  }
  return { ...receipt, ...saveReceipt, pushed: true, remote_updated: true, verification: "passed", cache_refreshed: true,
    revision_after: desired, match: true, stage: "complete" };
}

/** 校验由 wp-api 管理的文档类型和显示条件；Builder 文件只提供内容及页面设置。 */
function readDocumentConfiguration(input: ElementorToolInput, postType: ElementorPostType) {
  const requested = readOptionalString(input, "templateType");
  if (requested && !/^[a-z][a-z0-9_-]*$/.test(requested)) throw new Error("templateType must be a document type slug.");
  if (postType === "page" && requested && !["page", "wp-page"].includes(requested)) throw new Error("Header/footer and other library types require postType=elementor_library.");
  if (input.conditions !== undefined && (postType !== "elementor_library" || !Array.isArray(input.conditions)
    || input.conditions.length > 100 || input.conditions.some((value) => typeof value !== "string" || !/^(include|exclude)\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+){0,2}$/.test(value)))) {
    throw new Error("conditions requires elementor_library and an array of include/exclude condition paths.");
  }
  return { templateType: postType === "page" ? "wp-page" : requested, conditions: input.conditions as string[] | undefined };
}

/** 将单次操作的精简回执存入独立日志目录，不记录凭据或元素正文；日志失败不掩盖业务结果。 */
async function withElementorLog<T extends Record<string, unknown>>(operation: string, input: ElementorToolInput,
  options: ElementorWorkflowOptions, action: () => Promise<T>): Promise<T & {
    /** 成功写出的操作日志绝对路径。 */
    log_file?: string;
    /** 日志保存失败提示，不改变远端操作结果。 */
    log_error?: string;
  }> {
  const operationId = randomUUID();
  const startedAt = new Date().toISOString();
  /** 使用同一次操作标识排他写入记录，成功时返回绝对日志路径。 */
  async function save(result: Record<string, unknown>) {
    const directory = await exchangeDirectory(options.projectDirectory, "elementor-log");
    return (await writeJsonFileAtomically({ outputFile: resolve(directory, `${operation}-${operationId}.json`),
      value: { operation, operationId, startedAt, finishedAt: new Date().toISOString(),
        site_url: options.siteUrl, post_id: input.postId, post_type: input.postType ?? "page", result }, label: "Elementor work log" })).filePath;
  }
  let result: T;
  try { result = await action(); }
  catch (error) {
    // 失败日志只保留错误类别，避免上游错误正文携带敏感内容。
    await save({ stage: "failed", error_type: error instanceof Error ? error.name : "Error" }).catch(() => undefined);
    throw error;
  }
  const { error: omittedError, ...safeResult } = result;
  try { return { ...result, log_file: await save(safeResult) }; }
  catch { return { ...result, log_error: "Work log could not be written. Do not repeat completed remote operations." }; }
}

/** 拉取 JSON 到 elementor-page，并将执行回执单独写入 elementor-log。 */
export async function pullElementorPage(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  return withElementorLog("pull", input, options, () => pullElementorPageOperation(client, input, options));
}

/** 从 elementor-page 上传 JSON，并记录成功、部分失败或未知写入状态。 */
export async function pushElementorPage(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  return withElementorLog("push", input, options, () => pushElementorPageOperation(client, input, options));
}

/** 创建空的 Elementor 页面或模板库对象，默认草稿；创建后回读校验，失败保留已知 ID，禁止自动重建。 */
export async function createElementorPage(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  return withElementorLog("create", input, options, async () => {
    const siteUrl = requireWorkflowSiteUrl(options);
    const postType = readPostType(input);
    const title = readRequiredString(input, "title");
    const configuration = readDocumentConfiguration(input, postType);
    if (!configuration.templateType) throw new Error("Creating elementor_library requires templateType, such as header or footer.");
    const status = input.status ?? "draft";
    if (!["draft", "publish", "private", "pending"].includes(String(status))) throw new Error("Unsupported document status.");
    const body = { title, status, ...buildElementorMeta([], { templateType: configuration.templateType }) };
    body.meta._elementor_page_settings = {};
    if (configuration.conditions !== undefined) body.meta._elementor_conditions = configuration.conditions;
    const receipt = { post_id: undefined as number | undefined, site_url: siteUrl, post_type: postType, template_type: configuration.templateType,
      ...(configuration.conditions === undefined ? {} : { conditions: configuration.conditions, display_conditions_verified: false }) };
    let id: number | undefined;
    try {
      const response = await client.request<unknown>({ method: "POST", path: `wp/v2/${getElementorPostRoute(postType)}`,
        body, query: { _fields: "id" } });
      if (isRecord(response.data) && Number.isSafeInteger(response.data.id) && Number(response.data.id) > 0) id = Number(response.data.id);
    } catch (error) {
      if (error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
      return { ...receipt, created: null, stage: "write_unknown", error: error instanceof Error ? error.message : String(error),
        recovery: "Creation outcome is unknown; a document may already exist." };
    }
    if (!id) return { ...receipt, created: null, stage: "write_unknown", recovery: "No usable ID returned; a document may already exist." };
    try {
      const entity = await readEntity(client, postType, id, normalizeMaxDataBytes(options.maxDataBytes));
      if (entity.status !== status || !matchesElementorWrite(entity, body, createElementorRevision([]))) throw new Error("Created document did not retain the requested Elementor configuration.");
    } catch (error) {
      return { ...receipt, post_id: id, created: true, ready: false, stage: "verification",
        error: error instanceof Error ? error.message : String(error), recovery: "The returned document ID exists, but Elementor initialization is incomplete." };
    }
    return { ...receipt, post_id: id, created: true, ready: true, stage: "complete", status };
  });
}

/** 清理全站 Elementor 生成文件及元素缓存；官方接口成功时可以返回 null，不承诺立即重新生成文件。 */
export async function refreshElementorCache(client: WordPressClient) {
  const response = await client.request<unknown>({
    /** Elementor Core 的缓存路由，需要 manage_options 权限。 */
    path: ELEMENTOR_CACHE_API_PATH,
    /** 官方清理动作使用 DELETE。 */
    method: "DELETE"
  });
  if (response.data === false || (isRecord(response.data) && response.data.success === false)) {
    throw new Error("Elementor cache endpoint reported failure.");
  }
  return { cache_refreshed: true, scope: "site", regeneration: "on_demand", display_conditions_verified: false };
}

/** 读取或更新文档设置；页面设置按顶层键合并，数组整体替换，不改动元素树。 */
export async function manageElementorSettings(client: WordPressClient, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  const postId = readPostId(input);
  const postType = readPostType(input);
  const operation = input.operation;
  if (operation !== "get" && operation !== "update") throw new Error("operation must be get or update.");
  const maxBytes = normalizeMaxDataBytes(options.maxDataBytes);
  const path = `wp/v2/${getElementorPostRoute(postType)}/${postId}`;
  /** 只获取设置相关字段，避免读取庞大的元素树；密码仅用于内部验证，不返回调用方。 */
  async function readSettings() {
    const response = await client.request<unknown>({
      /** 文档原生 REST 地址。 */
      path,
      /** 编辑上下文读取当前保存值。 */
      method: "GET",
      /** 限定到设置及可见性所需字段。 */
      query: { context: "edit", _fields: "id,status,password,template,meta._elementor_edit_mode,meta._elementor_page_settings,meta._elementor_conditions" },
      /** 限制远端响应体积。 */
      maxResponseBytes: calculateEnvelopeLimit(maxBytes)
    });
    assertElementorEnabled(response.data);
    if (!isRecord(response.data) || !isRecord(response.data.meta)) throw new Error("Invalid Elementor settings response.");
    readPageSettings(response.data.meta._elementor_page_settings);
    return response.data as Record<string, unknown> & { /** REST 已暴露的文档元数据。 */ meta: Record<string, unknown> };
  }
  const current = await readSettings();
  if (operation === "get") {
    if (["pageSettings", "removePageSettings", "conditions", "status", "password", "template"].some((key) => input[key] !== undefined)) {
      throw new Error("get does not accept update fields.");
    }
    return { post_id: postId, post_type: postType, status: current.status, password_protected: !!current.password,
      template: current.template, page_settings: Array.isArray(current.meta._elementor_page_settings) ? {} : current.meta._elementor_page_settings,
      conditions: current.meta._elementor_conditions, display_conditions_verified: false };
  }
  const body: Record<string, unknown> = {};
  const meta: Record<string, unknown> = {};
  if (input.pageSettings !== undefined || input.removePageSettings !== undefined) {
    if (input.pageSettings !== undefined && !isRecord(input.pageSettings)) throw new Error("pageSettings must be an object.");
    const patch = input.pageSettings ?? {};
    assertBoundedJsonValue(patch, "pageSettings", maxBytes);
    const removals = input.removePageSettings ?? [];
    if (!Array.isArray(removals) || removals.some((key) => typeof key !== "string" || !key || ["__proto__", "constructor", "prototype"].includes(key))) {
      throw new Error("removePageSettings must contain safe non-empty setting names.");
    }
    const special = ["id", "post_title", "post_status", "template", "post_excerpt", "post_featured_image", "menu_order", "comment_status", "post_password"];
    if (Object.keys(patch).some((key) => special.includes(key))) throw new Error("Special WordPress fields must not be stored in pageSettings; use status/password/template or resource tools.");
    const settings = { ...(Array.isArray(current.meta._elementor_page_settings) ? {} : current.meta._elementor_page_settings as Record<string, unknown>), ...patch };
    for (const key of removals) {
      if (Object.hasOwn(patch, key)) throw new Error("A page setting cannot be updated and removed together.");
      delete settings[key];
    }
    assertBoundedJsonValue(settings, "Merged pageSettings", maxBytes);
    meta._elementor_page_settings = settings;
  }
  if (input.conditions !== undefined) {
    const configuration = readDocumentConfiguration(input, postType);
    if (!Object.hasOwn(current.meta, "_elementor_conditions")) throw new Error("Display conditions meta is not exposed by REST; check Elementor Pro and REST registration.");
    meta._elementor_conditions = configuration.conditions;
  }
  if (input.status !== undefined) {
    if (!["draft", "publish", "private", "pending"].includes(String(input.status))) throw new Error("Unsupported document status.");
    body.status = input.status;
  }
  if (input.password !== undefined) {
    if (typeof input.password !== "string") throw new Error("password must be a string; an empty string clears protection.");
    body.password = input.password;
  }
  if (input.template !== undefined) body.template = readRequiredString(input, "template");
  if (Object.keys(meta).length) body.meta = meta;
  if (!Object.keys(body).length) throw new Error("Provide at least one settings update.");
  /** 对比所有实际提交字段，兼容 PHP 空关联数组的 JSON 表示。 */
  function matches(entity: typeof current): boolean {
    return Object.entries(body).every(([key, value]) => key === "meta"
      ? Object.entries(meta).every(([name, expected]) => isDeepStrictEqual(
        name === "_elementor_page_settings" && Array.isArray(entity.meta[name]) && !(entity.meta[name] as unknown[]).length ? {} : entity.meta[name], expected))
      : isDeepStrictEqual(entity[key], value));
  }
  const receipt = { post_id: postId, post_type: postType, updated_fields: Object.keys(body).filter((key) => key !== "meta").concat(Object.keys(meta)),
    display_conditions_verified: false };
  let saveReceipt: ElementorSaveReceipt;
  try {
    saveReceipt = await saveElementorDocument(client, postType, postId, body, maxBytes);
  } catch (error) {
    if (error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
    return { ...receipt, updated: null, verification: "unknown", cache_refreshed: false, stage: "write_unknown",
      recovery: "Write outcome is unknown; read settings before retrying." };
  }
  try {
    if (!matches(await readSettings())) throw new Error("Settings verification mismatch.");
  } catch {
    return { ...receipt, ...saveReceipt, updated: null, write_accepted: true, verification: "failed", cache_refreshed: false, stage: "verification" };
  }
  try { await refreshElementorCache(client); }
  catch {
    return { ...receipt, ...saveReceipt, updated: true, verification: "passed", cache_refreshed: false, stage: "cache",
      recovery: "Settings saved and verified; retry wp_elementor_cache_refresh only." };
  }
  return { ...receipt, ...saveReceipt, updated: true, verification: "passed", cache_refreshed: true, stage: "complete" };
}

/** REST 保存回执；明确区分条件接口和未执行的完整编辑器保存流程。 */
interface ElementorSaveReceipt {
  /** REST 写入没有调用完整的 Elementor Document::save。 */
  elementor_saved: false;
  /** Pro 条件保存已执行并回读确认；不支持条件的文档为 false。 */
  conditions_saved: boolean;
  /** Pro 条件管理器已完成缓存重建。 */
  conditions_cache_regenerated: boolean;
  /** 提醒部分更新可能仍需用户在编辑器手动设置并保存。 */
  manual_save_note: string;
}

/** 使用 WordPress REST 保存内容，通过 Pro 自带表单接口保存显示条件，不依赖站点桥接。 */
async function saveElementorDocument(client: WordPressClient, postType: ElementorPostType, postId: number,
  body: Record<string, unknown>, maxBytes: number): Promise<ElementorSaveReceipt> {
  const meta = isRecord(body.meta) ? { ...body.meta } : {};
  const conditions = meta._elementor_conditions as string[] | undefined;
  delete meta._elementor_conditions;
  await client.request<unknown>({
    /** 内容和页面设置继续通过 WordPress 原生 REST 保存。 */
    path: `wp/v2/${getElementorPostRoute(postType)}/${postId}`,
    /** 写入只发送一次。 */
    method: "POST",
    /** 条件不直接写 meta，避免绕过 Pro 保存机制。 */
    body: { ...body, meta },
    /** 完整结果稍后回读验证。 */
    query: { _fields: "id" },
    /** 限制异常响应大小。 */
    maxResponseBytes: calculateEnvelopeLimit(maxBytes)
  });
  if (conditions !== undefined) {
    const form = new URLSearchParams();
    // Pro 使用 get_body_params()，必须提交表单而非 JSON；空集合省略 conditions 即清除。
    conditions.forEach((condition, index) => {
      const parts = condition.split("/");
      ["type", "name", "sub_name", "sub_id"].forEach((key, part) => form.append(`conditions[${index}][${key}]`, parts[part] ?? ""));
    });
    try {
      const response = await client.request<unknown>({
        /** Elementor Pro Site Editor 自带的模板显示条件接口。 */
        path: `elementor/v1/site-editor/templates-conditions/${postId}/`,
        /** 保存接口支持 POST，写入不自动重试。 */
        method: "POST",
        /** 显式使用 PHP 可解析的嵌套表单。 */
        body: form,
        /** 明确声明表单类型，确保空条件集合也按表单解析。 */
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        /** 限制错误响应大小。 */
        maxResponseBytes: calculateEnvelopeLimit(maxBytes)
      });
      if (response.data !== true) throw new Error("Pro conditions endpoint did not confirm success (the template may be locked).");
    } catch (error) {
      // 原生内容已被接受，不能把后续 Pro 4xx 当成整次操作未写入。
      throw new Error(`WordPress content was accepted, but Pro condition saving failed or is uncertain. Check the document before retrying. ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { elementor_saved: false, conditions_saved: conditions !== undefined, conditions_cache_regenerated: conditions !== undefined,
    manual_save_note: "REST updates do not run the full Elementor editor save lifecycle. Some changes may require manually reapplying the settings and saving once in Elementor." };
}

/** 将已注册的 Elementor 工具分派到站点操作。 */
export async function executeElementorTool(toolName: ElementorToolName, client: WordPressClient | undefined, input: ElementorToolInput, options: ElementorWorkflowOptions = {}) {
  const remote = requireElementorClient(client, toolName);
  switch (toolName) {
    case "wp_elementor_cache_refresh": return refreshElementorCache(remote);
    case "wp_elementor_settings": return manageElementorSettings(remote, input, options);
    case "wp_elementor_create": return createElementorPage(remote, input, options);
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
