import { projectResource, resolveProjection, toRestFields } from "../../support/projection.js";
import { toListResult, type Pagination } from "../../support/response.js";
import { forEachDynamicPage } from "../../support/pagination.js";
import { compactObject } from "../../support/objects.js";
import { mutationReceipt, wantsFullResult, type MutationReceipt } from "../../support/mutation-receipt.js";
import { resolveContentInput } from "./input.js";
import { convertHtmlToGutenberg } from "../../support/content-utils/gutenberg.js";
import {
  isJsonObject,
  readJsonObjectArrayFile,
  readJsonObjectFile,
  writeJsonFileAtomically,
  type JsonObject,
} from "../../support/files/json.js";
import {
  getResourceTargetConfig,
  type PostResourceTarget,
  type ResourceTarget,
  type TaxonomyResourceTarget,
} from "./definitions.js";
import type { QueryParameters, WordPressClient } from "../../../core/index.js";
import {
  executeWordPressBatch,
  isInvalidWordPressPageNumberError,
  normalizeWordPressBatchError,
  type WordPressBatchError,
  type WordPressBatchRequest,
} from "../../support/wordpress.js";
import { assertPerPage, assertPositiveId, assertUniquePositiveIds } from "../../support/validation.js";

/** 单个资源批量 JSON 文件允许占用的最大字节数。 */
const MAX_RESOURCE_BATCH_JSON_BYTES = 25 * 1024 * 1024;

/** WordPress REST 资源实体中资源工具会读取的字段集合。 */
export interface WordPressResourceEntity {
  /** 实体 ID。 */
  id?: number;
  /** 内容资源标题对象。 */
  title?: { raw?: string; rendered?: string };
  /** 资源 slug。 */
  slug?: string;
  /** 内容资源状态。 */
  status?: string;
  /** 内容资源摘要对象。 */
  excerpt?: { raw?: string; rendered?: string };
  /** 内容资源正文对象。 */
  content?: { raw?: string; rendered?: string };
  /** 特色媒体附件 ID。 */
  featured_media?: number;
  /** 文章分类 ID。 */
  categories?: number[];
  /** 已通过 REST 暴露的 meta。 */
  meta?: Record<string, unknown>;
  /** taxonomy 名称。 */
  name?: string;
  /** taxonomy 描述。 */
  description?: string;
  /** taxonomy 父级 ID。 */
  parent?: number;
  /** 允许保留 WordPress 或插件返回的其他字段。 */
  [key: string]: unknown;
}

/** WordPress 原生文章集合可选的排序字段，层级文章类型可按菜单顺序排序。 */
export const POST_ORDER_FIELDS = [
  "author",
  "date",
  "id",
  "include",
  "modified",
  "parent",
  "relevance",
  "slug",
  "include_slugs",
  "title",
  "menu_order",
] as const;

/** 资源集合查询共享字段。 */
export interface ResourceQueryInput {
  /** 要查询的判别资源目标。 */
  target: ResourceTarget;
  /** 按单个或多个固定链接别名匹配。 */
  slug?: string | string[];
  /** 文章作者编号。 */
  author?: number | number[];
  /** 按分类编号筛选文章。 */
  categories?: number[];
  /** 按标签编号筛选文章。 */
  tags?: number[];
  /** 排序方向。 */
  order?: "asc" | "desc";
  /** 用于 REST 排序的字段名。 */
  orderBy?: (typeof POST_ORDER_FIELDS)[number];
  /** 要排除的文章编号。 */
  exclude?: number[];
  /** 仅返回此时间之后发布的文章。 */
  after?: string;
  /** 仅返回此时间之前发布的文章。 */
  before?: string;
  /** 可选全文搜索文本。 */
  search?: string;
  /** 可选资源状态。 */
  status?: string;
  /** 可选资源 ID 白名单。 */
  include?: number[];
  /** taxonomy 父级筛选；0 表示仅返回顶级术语。 */
  parent?: number;
  /** taxonomy 查询是否隐藏没有关联对象的空术语。 */
  hideEmpty?: boolean;
}

/** 资源计数工具输入。 */
export interface ResourceCountInput extends ResourceQueryInput {
  /** 用于计算总页数的每页条目数，默认 100。 */
  perPage?: number;
}

/** 资源列表工具输入。 */
export interface ResourceListInput extends ResourceQueryInput {
  /** 精确实体字段路径，下推到 REST _fields 并在本地兜底投影，不影响导出。 */
  fields?: string[];
  /** 当前内联结果页码。 */
  page?: number;
  /** 当前内联结果每页条目数。 */
  perPage?: number;
  /** 可选全量 JSON 对象数组输出路径，可直接用于批量更新或创建。 */
  outputFile?: string;
  /** 仅导出全部匹配记录，省略列表预览请求；必须同时提供 outputFile。 */
  exportOnly?: boolean;
  /** 是否在导出全部成功后原子替换已存在的输出文件。 */
  overwrite?: boolean;
}

/** 单个资源读取工具输入。 */
export interface ResourceGetInput {
  /** 精确实体字段路径，下推到 REST _fields 并在本地兜底投影，不影响导出。 */
  fields?: string[];
  /** 要读取的判别资源目标。 */
  target: ResourceTarget;
  /** 要读取的正安全整数资源 ID。 */
  id: number;
  /** 读取上下文；edit 请求编辑权限并返回可编辑的原始内容，默认保持 WordPress view 行为。 */
  context?: "view" | "edit";
}

/** 统一资源查询工具输入；operation 决定执行计数、列表或单条读取。 */
export interface ResourceQueryToolInput extends ResourceListInput {
  /** 查询操作：count 仅返回数量，list 返回分页列表，get 按 ID 返回单条资源。 */
  operation: "count" | "list" | "get";
  /** get 操作必填的资源 ID。 */
  id?: number;
  /** get 操作使用的读取上下文。 */
  context?: "view" | "edit";
}

/** Post 类型资源创建和更新共享的写入字段。 */
export interface PostResourceBodyInput {
  /** 站点当地发布时间。 */
  date?: string;
  /** 格林尼治标准发布时间。 */
  dateGmt?: string;
  /** 标签编号，空数组清空关联。 */
  tags?: number[];
  /** 层级内容的父级编号，零表示顶级。 */
  parent?: number;
  /** 页面或支持该字段的自定义文章的排序值。 */
  menuOrder?: number;
  /** 文章、页面或产品标题。 */
  title?: string;
  /** 资源 slug。 */
  slug?: string;
  /** 文章、页面或产品状态。 */
  status?: string;
  /** 文章、页面或产品摘要。 */
  excerpt?: string;
  /** 直接传入的正文内容，优先级高于 contentFile。 */
  content?: string;
  /** 保存正文内容的本地文件路径。 */
  contentFile?: string;
  /** 是否把解析后的 HTML 正文转换为 Gutenberg 区块标记。 */
  gutenberg?: boolean;
  /** 特色媒体附件 ID，0 表示清空。 */
  featuredMedia?: number;
  /** 分类 ID 数组；映射字段由资源注册配置决定，空数组表示清空。 */
  categories?: number[];
  /** 目标 REST 资源已经注册并允许写入的 meta 字段。 */
  meta?: Record<string, unknown>;
  /** 保存完整 WordPress REST meta 对象的本地 JSON 文件路径。 */
  metaFile?: string;
}

/** Taxonomy 类型资源创建和更新共享的写入字段。 */
export interface TaxonomyResourceBodyInput {
  /** taxonomy 资源名称。 */
  name?: string;
  /** 资源 slug。 */
  slug?: string;
  /** taxonomy 资源描述。 */
  description?: string;
  /** taxonomy 父级 ID，0 表示移除父级。 */
  parent?: number;
  /** 目标 REST taxonomy 已经注册并允许写入的 meta 字段。 */
  meta?: Record<string, unknown>;
  /** 保存完整 WordPress REST meta 对象的本地 JSON 文件路径。 */
  metaFile?: string;
}

/** 资源写入工具能够处理的两类数据联合。 */
export type ResourceBodyInput = PostResourceBodyInput | TaxonomyResourceBodyInput;

/** 单条资源创建工具输入。 */
export type ResourceCreateInput = ResourceWriteOutputInput &
  (
    | { target: PostResourceTarget; data: PostResourceBodyInput }
    | { target: TaxonomyResourceTarget; data: TaxonomyResourceBodyInput }
  );

/** 单条写入的输出选择，不影响提交的数据和校验。 */
export interface ResourceWriteOutputInput {
  /** 默认返回摘要回执；full 返回完整实体。 */
  detail?: "overview" | "full";
}

/** 单条资源更新工具输入。 */
export type ResourceUpdateInput = ResourceWriteOutputInput &
  (
    | { target: PostResourceTarget; id: number; data: PostResourceBodyInput }
    | { target: TaxonomyResourceTarget; id: number; data: TaxonomyResourceBodyInput }
  );

/** 单条资源删除工具输入。 */
export interface ResourceDeleteInput extends ResourceGetInput, ResourceWriteOutputInput {
  /** 是否执行永久删除；taxonomy 资源必须显式设为 true。 */
  force?: boolean;
}

/** 批量工具允许直接提供的 Post 字段，不支持逐项本地文件。 */
export type PostResourceBatchBodyInput = Omit<PostResourceBodyInput, "contentFile" | "metaFile">;

/** 批量工具允许直接提供的 taxonomy 字段，不支持逐项本地文件。 */
export type TaxonomyResourceBatchBodyInput = Omit<TaxonomyResourceBodyInput, "metaFile">;

/** 批量工具允许直接提供的两类资源数据。 */
export type ResourceBatchBodyInput = PostResourceBatchBodyInput | TaxonomyResourceBatchBodyInput;

/** 批量创建中的单条输入。 */
export interface ResourceBatchCreateItem<TData extends ResourceBatchBodyInput = ResourceBatchBodyInput> {
  /** 可选来源 ID，仅用于关联导出数据与新建结果，不发送给 WordPress。 */
  id?: number;
  /** 当前记录要写入的直接资源字段。 */
  data: TData;
}

/** 批量更新中的单条输入。 */
export interface ResourceBatchUpdateItem<TData extends ResourceBatchBodyInput = ResourceBatchBodyInput> {
  /** 要更新的资源 ID。 */
  id: number;
  /** 当前记录要写入的直接资源字段。 */
  data: TData;
}

/** 批量创建工具输入；jsonFile 根节点必须是创建对象数组。 */
export type ResourceBatchCreateInput =
  { target: PostResourceTarget; jsonFile: string } | { target: TaxonomyResourceTarget; jsonFile: string };

/** 批量更新工具输入；jsonFile 根节点必须是更新对象数组。 */
export type ResourceBatchUpdateInput =
  { target: PostResourceTarget; jsonFile: string } | { target: TaxonomyResourceTarget; jsonFile: string };

/** 批量删除 JSON 文件中的单个对象。 */
export interface ResourceBatchDeleteItem {
  /** 要删除的资源 ID。 */
  id: number;
}

/** 统一资源创建工具输入；data 表示单条创建，jsonFile 表示批量创建。 */
export type ResourceCreateToolInput = ResourceWriteOutputInput & (ResourceCreateInput | ResourceBatchCreateInput);

/** 统一资源更新工具输入；id 与 data 表示单条更新，jsonFile 表示批量更新。 */
export type ResourceUpdateToolInput = ResourceWriteOutputInput & (ResourceUpdateInput | ResourceBatchUpdateInput);

/** 统一资源删除工具输入；id 表示单条删除，jsonFile 表示批量删除。 */
export interface ResourceDeleteToolInput extends ResourceWriteOutputInput {
  /** 要删除的判别资源目标。 */
  target: ResourceTarget;
  /** 单条删除使用的资源 ID；与 jsonFile 互斥。 */
  id?: number;
  /** 批量删除对象数组 JSON 文件；与 id 互斥。 */
  jsonFile?: string;
  /** 是否永久删除；taxonomy 资源必须显式设为 true。 */
  force?: boolean;
}

/** 资源计数工具返回结构。 */
export interface ResourceCountResult {
  /** 对应的判别资源目标。 */
  target: ResourceTarget;
  /** 匹配查询的资源总数。 */
  total: number;
  /** 按 perPage 计算的总页数。 */
  totalPages: number;
  /** 实际用于计算分页的每页条目数。 */
  perPage: number;
}

/** 资源 JSON 对象数组导出结果。 */
export interface ResourceExportResult {
  /** JSON 文件绝对路径。 */
  file_path: string;
  /** 实际导出的数据行数。 */
  rows: number;
  /** 实际成功读取并写入的分页数。 */
  totalPages: number;
  /** JSON 文件的 UTF-8 字节数。 */
  bytes: number;
  /** JSON 文件内容的 SHA-256。 */
  sha256: string;
}

/** 仅导出模式的返回结构；省略未查询的 items 和 pagination，不用空集合伪装预览。 */
export interface ResourceExportOnlyResult {
  /** 标记本次调用未查询内联预览。 */
  exportOnly: true;
  /** 实际写出的文件、行数与读取页数。 */
  export: ResourceExportResult;
}

/** 资源列表工具返回结构。 */
export interface ResourceListResult {
  /** 当前分页资源。 */
  items: WordPressResourceEntity[];
  /** WordPress 分页信息。 */
  pagination: Pagination;
  /** 提供 outputFile 时生成的全量 JSON 信息。 */
  export?: ResourceExportResult;
}

/** 已校验大小的批量条目共用字段。 */
interface PreparedBatchEntry {
  /** 原始输入中的稳定顺序索引。 */
  index: number;
  /** 已准备好的 WordPress 子请求。 */
  request: WordPressBatchRequest;
}

/** 已准备好的批量创建条目。 */
interface PreparedBatchCreateEntry extends PreparedBatchEntry {
  /** 可选来源 ID，仅用于结果关联。 */
  sourceId?: number;
}

/** 已准备好的批量更新条目。 */
interface PreparedBatchUpdateEntry extends PreparedBatchEntry {
  /** 要更新的 WordPress 资源 ID。 */
  id: number;
}

/** 已准备好的批量删除条目。 */
interface PreparedBatchDeleteEntry extends PreparedBatchEntry {
  /** 要删除的 WordPress 资源 ID。 */
  id: number;
}

/** 资源批量操作单项结果。 */
export interface ResourceBatchItemResult {
  /** 从零开始的输入顺序索引。 */
  index: number;
  /** 批量创建时可选的原始来源 ID。 */
  sourceId?: number;
  /** 创建后或更新目标的 WordPress ID。 */
  id?: number;
  /** 当前记录是否成功。 */
  success: boolean | null;
  /** 仅用于未知或尚未执行的条目；success=null，不能视为已失败。 */
  state?: "unknown" | "not_executed";
  /** 失败后的规范化错误。 */
  error?: WordPressBatchError;
}

/** 资源批量操作汇总结果。 */
export interface ResourceBatchResult {
  /** 本次操作使用的判别资源目标。 */
  target: ResourceTarget;
  /** 输入记录总数。 */
  total: number;
  /** 成功记录数。 */
  succeeded: number;
  /** 失败记录数。 */
  failed: number;
  /** 已发出但无法确认结果的条目数；必须先核对站点，不得直接重跑创建。 */
  unknown: number;
  /** 中断后尚未发送的条目数。 */
  notExecuted: number;
  /** 结果未知时的核查提示，避免盲目重跑已确认创建的条目。 */
  recovery?: string;
  /** 与输入顺序一致的逐项结果。 */
  items: ResourceBatchItemResult[];
}

/** 校验可清空 ID 是非负安全整数。 */
function assertOptionalNonNegativeId(id: number | undefined, label: string): void {
  if (id !== undefined && (!Number.isSafeInteger(id) || id < 0)) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
}

/** 校验 taxonomy ID 数组仅包含正安全整数，并允许空数组清空关联。 */
function assertTaxonomyIds(ids: number[] | undefined, label: string): void {
  if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))) {
    throw new Error(`${label} must contain only positive integers.`);
  }
}

/** 判断未知值是否为普通 JSON 对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value);
}

/** Handler 内部用于统一读取两类可选字段的宽松资源数据。 */
type AnyResourceBodyInput = Partial<PostResourceBodyInput & TaxonomyResourceBodyInput>;

/** 解析内联或文件形式的 WordPress REST meta。 */
async function resolveResourceMeta(input: AnyResourceBodyInput): Promise<Record<string, unknown> | undefined> {
  if (input.meta !== undefined && input.metaFile !== undefined) {
    throw new Error("Provide either meta or metaFile, not both.");
  }
  if (input.meta !== undefined) {
    if (!isRecord(input.meta)) {
      throw new Error("meta must be a JSON object.");
    }
    return input.meta;
  }
  if (input.metaFile === undefined) {
    return undefined;
  }
  return readJsonObjectFile(input.metaFile, { label: "Meta file" });
}

/** 导出元数据副本，并调用资源注册时提供的转换 Hook。 */
function exportResourceMeta(target: ResourceTarget, meta: unknown): Record<string, unknown> | undefined {
  if (!isRecord(meta)) return undefined;
  const copy = structuredClone(meta);
  return getResourceTargetConfig(target).exportMeta?.(copy) ?? copy;
}

/** 返回输入中所有显式提供的字段名称。 */
function findProvidedFields(input: AnyResourceBodyInput, fields: readonly (keyof AnyResourceBodyInput)[]): string[] {
  return fields.filter((field) => input[field] !== undefined);
}

/** 校验资源写入字段与内容或 taxonomy 类型一致。 */
function assertResourceBodyFields(target: ResourceTarget, input: AnyResourceBodyInput): void {
  const config = getResourceTargetConfig(target);
  const unsupportedFields =
    config.type === "taxonomy"
      ? findProvidedFields(input, [
          "title",
          "status",
          "excerpt",
          "content",
          "contentFile",
          "gutenberg",
          "featuredMedia",
          "categories",
          "tags",
          "date",
          "dateGmt",
          "menuOrder",
        ])
      : findProvidedFields(input, ["name", "description"]);
  if (input.parent !== undefined && !(config.hierarchical ?? config.type === "taxonomy"))
    unsupportedFields.push("parent");

  if (config.type === "post") {
    if (input.tags !== undefined && !config.tagField) unsupportedFields.push("tags");
    if (input.menuOrder !== undefined && !config.supportsMenuOrder) unsupportedFields.push("menuOrder");
    if (!config.categoryField && input.categories !== undefined) {
      unsupportedFields.push("categories");
    }
  }
  if (unsupportedFields.length > 0) {
    throw new Error(`Fields are not supported for ${target.resource}: ${unsupportedFields.join(", ")}.`);
  }
}

/** 把 MCP 资源写入字段转换为 WordPress REST 请求体。 */
async function buildResourceBody(target: ResourceTarget, input: ResourceBodyInput): Promise<Record<string, unknown>> {
  const bodyInput = input as AnyResourceBodyInput;
  assertResourceBodyFields(target, bodyInput);
  const config = getResourceTargetConfig(target);
  const meta = await resolveResourceMeta(bodyInput);
  if (meta) config.validateMeta?.(structuredClone(meta));
  if (config.type === "taxonomy") {
    assertOptionalNonNegativeId(bodyInput.parent, "Parent");
    return compactObject({
      name: bodyInput.name,
      slug: bodyInput.slug,
      description: bodyInput.description,
      parent: bodyInput.parent,
      meta,
    });
  }

  assertOptionalNonNegativeId(bodyInput.featuredMedia, "Featured media");
  assertTaxonomyIds(bodyInput.categories, "Categories");
  assertTaxonomyIds(bodyInput.tags, "Tags");
  assertOptionalNonNegativeId(bodyInput.parent, "Parent");
  if (bodyInput.menuOrder !== undefined && !Number.isSafeInteger(bodyInput.menuOrder))
    throw new TypeError("menuOrder must be an integer.");
  assertDateTime(bodyInput.date, "date");
  assertDateTime(bodyInput.dateGmt, "dateGmt");
  if (bodyInput.date !== undefined && bodyInput.dateGmt !== undefined)
    throw new TypeError("Use date or dateGmt, not both.");
  const resolvedContent = await resolveContentInput({ content: bodyInput.content, contentFile: bodyInput.contentFile });
  const content =
    resolvedContent === undefined
      ? undefined
      : bodyInput.gutenberg
        ? convertHtmlToGutenberg(resolvedContent)
        : resolvedContent;
  const categoryFields = config.categoryField ? { [config.categoryField]: bodyInput.categories } : {};
  return compactObject({
    /** 站点本地时间。 */
    date: bodyInput.date,
    /** UTC 发布时间。 */
    date_gmt: bodyInput.dateGmt,
    /** 父页面编号。 */
    parent: bodyInput.parent,
    /** 页面显示顺序。 */
    menu_order: bodyInput.menuOrder,
    /** 将标签写入注册时指定的分类法字段。 */
    ...(config.tagField ? { [config.tagField]: bodyInput.tags } : {}),
    title: bodyInput.title,
    slug: bodyInput.slug,
    status: bodyInput.status,
    excerpt: bodyInput.excerpt,
    content,
    featured_media: bodyInput.featuredMedia,
    ...categoryFields,
    meta,
  });
}

/** 验证 WordPress 使用的 ISO 时间，避免无效日期被自动滚动到下个月。 */
function assertDateTime(value: unknown, label: string): void {
  if (value === undefined) return;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw new TypeError(label + " must be an ISO 8601 date-time.");
}

/** 仅文章类型支持的集合筛选字段。 */
const postFilters = [
  "status",
  "author",
  "categories",
  "tags",
  "order",
  "orderBy",
  "exclude",
  "after",
  "before",
] as const;

/** 计数、分页及全量导出共用相同的筛选约束。 */
function validateCollection(input: ResourceCountInput) {
  const config = getResourceTargetConfig(input.target);
  assertPerPage(input.perPage);
  assertUniquePositiveIds(input.include, "Include");
  const slugs = Array.isArray(input.slug) ? input.slug : [input.slug];
  if (input.slug !== undefined && (!slugs.length || slugs.some((slug) => typeof slug !== "string" || !slug.trim())))
    throw new TypeError("Invalid slug.");
  if (config.type === "taxonomy") {
    const invalid = postFilters.find((key) => input[key] !== undefined);
    if (invalid) throw new Error("Taxonomy resource queries do not support " + invalid + ".");
    if (config.hierarchical === false && input.parent !== undefined)
      throw new Error("Non-hierarchical terms do not support parent.");
    assertOptionalNonNegativeId(input.parent, "Parent");
    if (input.hideEmpty !== undefined && typeof input.hideEmpty !== "boolean")
      throw new Error("hideEmpty must be a boolean.");
  } else {
    if (input.parent !== undefined || input.hideEmpty !== undefined)
      throw new Error("Post resource queries do not support parent or hideEmpty.");
    for (const key of ["categories", "tags", "exclude", "author"] as const) {
      const value = input[key];
      if (value === undefined) continue;
      if (key === "author" && typeof value === "number") assertPositiveId(value, key);
      else {
        if (!Array.isArray(value) || !value.length) throw new TypeError(key + " must be a non-empty ID array.");
        assertUniquePositiveIds(value, key);
      }
    }
    if (input.categories && !config.categoryField) throw new Error("Unsupported categories filter.");
    if (input.tags && !config.tagField) throw new Error("Unsupported tags filter.");
    if (input.order !== undefined && !["asc", "desc"].includes(input.order)) throw new Error("Invalid order.");
    if (input.orderBy !== undefined && !POST_ORDER_FIELDS.includes(input.orderBy)) throw new Error("Invalid orderBy.");
    if (input.orderBy === "menu_order" && !config.supportsMenuOrder) throw new Error("Unsupported menu_order.");
    assertDateTime(input.after, "after");
    assertDateTime(input.before, "before");
  }
  return config;
}

/** 构造资源集合查询，并可覆盖分页窗口和编辑上下文。 */
function buildResourceQuery(
  input: ResourceQueryInput,
  pagination?: { page: number; perPage: number },
  editContext = false,
): QueryParameters {
  const config = getResourceTargetConfig(input.target);
  return compactObject({
    /** 一个或多个精确匹配的别名。 */
    slug: Array.isArray(input.slug) ? input.slug.join(",") : input.slug,
    /** 作者筛选。 */
    author: Array.isArray(input.author) ? input.author.join(",") : input.author,
    /** 使用注册的分类法 REST 字段筛选文章。 */
    ...(config.categoryField ? { [config.categoryField]: input.categories?.join(",") } : {}),
    /** 使用注册的标签 REST 字段筛选文章。 */
    ...(config.tagField ? { [config.tagField]: input.tags?.join(",") } : {}),
    /** 排序方向。 */
    order: input.order,
    /** 排序字段。 */
    orderby: input.orderBy,
    /** 排除指定文章。 */
    exclude: input.exclude?.join(","),
    /** 发布时间下限。 */
    after: input.after,
    /** 发布时间上限。 */
    before: input.before,
    search: input.search,
    status: input.status,
    include: input.include?.join(","),
    parent: input.parent,
    hide_empty: input.hideEmpty,
    page: pagination?.page,
    per_page: pagination?.perPage,
    context: editContext ? "edit" : undefined,
  }) as QueryParameters;
}

/** 从 WordPress 可编辑字段中提取原始文本，并在必要时回退到渲染文本。 */
function extractEditableText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (!isRecord(value)) return undefined;
  if (typeof value.raw === "string") return value.raw;
  return typeof value.rendered === "string" ? value.rendered : undefined;
}

/** 把 WordPress 实体转换为可直接批量更新、也可作为创建来源的统一 JSON 对象。 */
function createResourceTransferItem(entity: WordPressResourceEntity, target: ResourceTarget): ResourceBatchUpdateItem {
  assertPositiveId(entity.id, "Exported resource id");
  const { categoryField, tagField, hierarchical, supportsMenuOrder } = getResourceTargetConfig(target);
  const tags = tagField ? entity[tagField] : undefined;
  const categories = categoryField ? entity[categoryField] : undefined;
  const data =
    target.type === "post"
      ? compactObject({
          title: extractEditableText(entity.title),
          slug: typeof entity.slug === "string" ? entity.slug : undefined,
          status: typeof entity.status === "string" ? entity.status : undefined,
          excerpt: extractEditableText(entity.excerpt),
          content: extractEditableText(entity.content),
          featuredMedia: typeof entity.featured_media === "number" ? entity.featured_media : undefined,
          /** 优先保留站点本地时间，只有 GMT 可用时回退。 */
          date: typeof entity.date === "string" ? entity.date : undefined,
          /** 避免在批量回写时同时传入两种时间。 */
          dateGmt: typeof entity.date !== "string" && typeof entity.date_gmt === "string" ? entity.date_gmt : undefined,
          /** 保留层级页面的父级关系。 */
          parent: hierarchical && typeof entity.parent === "number" ? entity.parent : undefined,
          /** 保留页面排序。 */
          menuOrder: supportsMenuOrder && typeof entity.menu_order === "number" ? entity.menu_order : undefined,
          /** 保留标签关联。 */
          tags: Array.isArray(tags) ? tags : undefined,
          categories: Array.isArray(categories) ? categories : undefined,
          meta: exportResourceMeta(target, entity.meta),
        })
      : compactObject({
          name: typeof entity.name === "string" ? entity.name : undefined,
          slug: typeof entity.slug === "string" ? entity.slug : undefined,
          description: typeof entity.description === "string" ? entity.description : undefined,
          parent: hierarchical !== false && typeof entity.parent === "number" ? entity.parent : undefined,
          meta: exportResourceMeta(target, entity.meta),
        });
  return { id: entity.id, data: data as ResourceBatchBodyInput };
}

/** 将全部匹配资源导出为与批量更新输入一致的 JSON 对象数组。 */
async function exportResourceJson(client: WordPressClient, input: ResourceListInput): Promise<ResourceExportResult> {
  const config = getResourceTargetConfig(input.target);
  const transferItems: ResourceBatchUpdateItem[] = [];
  const firstPage = await client
    .request<WordPressResourceEntity[]>({
      method: "GET",
      path: `wp/v2/${config.route}`,
      query: buildResourceQuery(input, { page: 1, perPage: 100 }, true),
    })
    .then(toListResult);
  const totalPages = await forEachDynamicPage({
    firstPage,
    loadPage: (page) =>
      client
        .request<WordPressResourceEntity[]>({
          method: "GET",
          path: `wp/v2/${config.route}`,
          query: buildResourceQuery(input, { page, perPage: 100 }, true),
        })
        .then(toListResult),
    consumePage: async (items) => {
      transferItems.push(...items.map((entity) => createResourceTransferItem(entity, input.target)));
    },
    isTerminalPageError: isInvalidWordPressPageNumberError,
  });
  const serializedBytes = Buffer.byteLength(`${JSON.stringify(transferItems, null, 2)}\n`, "utf8");
  if (serializedBytes > MAX_RESOURCE_BATCH_JSON_BYTES) {
    throw new Error(
      `Resource JSON export exceeds the reusable batch file limit of ${MAX_RESOURCE_BATCH_JSON_BYTES} bytes; narrow the query before exporting.`,
    );
  }
  const exported = await writeJsonFileAtomically({
    outputFile: input.outputFile as string,
    value: transferItems,
    overwrite: input.overwrite,
    label: "Resource JSON",
  });
  return {
    file_path: exported.filePath,
    rows: transferItems.length,
    totalPages,
    bytes: exported.bytes,
    sha256: exported.sha256,
  };
}

/** 在运行时拒绝批量条目携带未经过逐项路径边界校验的本地文件字段。 */
function assertBatchItemHasNoLocalFiles(item: ResourceBatchBodyInput, index: number): void {
  const runtimeItem = item as AnyResourceBodyInput;
  if (runtimeItem.contentFile !== undefined || runtimeItem.metaFile !== undefined) {
    throw new Error(`Resource batch item ${index + 1} does not support contentFile or metaFile.`);
  }
}

/** 批量 JSON 对象允许出现的全部资源数据字段。 */
const RESOURCE_BATCH_DATA_FIELDS = new Set([
  "title",
  "slug",
  "status",
  "excerpt",
  "content",
  "gutenberg",
  "featuredMedia",
  "categories",
  "tags",
  "date",
  "dateGmt",
  "menuOrder",
  "meta",
  "name",
  "description",
  "parent",
]);

/** 拒绝 JSON 对象中当前结构未声明的字段。 */
function assertExactJsonObjectFields(value: JsonObject, allowedFields: ReadonlySet<string>, label: string): void {
  const unknownFields = Object.keys(value).filter((field) => !allowedFields.has(field));
  if (unknownFields.length > 0) {
    throw new Error(`${label} contains unsupported fields: ${unknownFields.join(", ")}.`);
  }
}

/** 校验从批量 JSON 文件读取的资源 data 对象基础类型。 */
function parseResourceBatchBody(value: unknown, index: number): ResourceBatchBodyInput {
  const label = `Resource batch item ${index + 1} data`;
  if (!isJsonObject(value)) throw new Error(`${label} must be a JSON object.`);
  assertExactJsonObjectFields(value, RESOURCE_BATCH_DATA_FIELDS, label);
  for (const field of ["title", "slug", "status", "excerpt", "content", "name", "description"] as const) {
    if (value[field] !== undefined && typeof value[field] !== "string") {
      throw new Error(`${label}.${field} must be a string.`);
    }
  }
  if (value.gutenberg !== undefined && typeof value.gutenberg !== "boolean") {
    throw new Error(`${label}.gutenberg must be a boolean.`);
  }
  for (const field of ["featuredMedia", "parent"] as const) {
    if (
      value[field] !== undefined &&
      (typeof value[field] !== "number" || !Number.isSafeInteger(value[field]) || value[field] < 0)
    ) {
      throw new Error(`${label}.${field} must be a non-negative integer.`);
    }
  }
  assertTaxonomyIds(value.categories as number[] | undefined, `${label}.categories`);
  if (value.meta !== undefined && !isJsonObject(value.meta)) {
    throw new Error(`${label}.meta must be a JSON object.`);
  }
  return value as ResourceBatchBodyInput;
}

/** 从对象数组 JSON 文件读取并校验批量创建条目。 */
async function readBatchCreateItems(input: ResourceBatchCreateInput): Promise<ResourceBatchCreateItem[]> {
  const values = await readJsonObjectArrayFile(input.jsonFile, {
    label: "Resource batch create JSON file",
    maxBytes: MAX_RESOURCE_BATCH_JSON_BYTES,
    minItems: 1,
  });
  return values.map((value, index) => {
    const label = `Resource batch create item ${index + 1}`;
    assertExactJsonObjectFields(value, new Set(["id", "data"]), label);
    if (value.id !== undefined) assertPositiveId(value.id, `${label} source id`);
    return { id: value.id as number | undefined, data: parseResourceBatchBody(value.data, index) };
  });
}

/** 从对象数组 JSON 文件读取并校验批量更新条目。 */
async function readBatchUpdateItems(input: ResourceBatchUpdateInput): Promise<ResourceBatchUpdateItem[]> {
  const values = await readJsonObjectArrayFile(input.jsonFile, {
    label: "Resource batch update JSON file",
    maxBytes: MAX_RESOURCE_BATCH_JSON_BYTES,
    minItems: 1,
  });
  return values.map((value, index) => {
    const label = `Resource batch update item ${index + 1}`;
    assertExactJsonObjectFields(value, new Set(["id", "data"]), label);
    assertPositiveId(value.id, `${label} id`);
    return { id: value.id, data: parseResourceBatchBody(value.data, index) };
  });
}

/** 从对象数组 JSON 文件读取并校验批量删除条目。 */
async function readBatchDeleteItems(jsonFile: string): Promise<ResourceBatchDeleteItem[]> {
  const values = await readJsonObjectArrayFile(jsonFile, {
    label: "Resource batch delete JSON file",
    maxBytes: MAX_RESOURCE_BATCH_JSON_BYTES,
    minItems: 1,
  });
  return values.map((value, index) => {
    const label = `Resource batch delete item ${index + 1}`;
    assertExactJsonObjectFields(value, new Set(["id"]), label);
    assertPositiveId(value.id, `${label} id`);
    return { id: value.id };
  });
}

/** 仅请求一个资源 ID 获取总数，再按调用方指定的分页大小计算总页数。 */
export async function countResource(client: WordPressClient, input: ResourceCountInput): Promise<ResourceCountResult> {
  const config = validateCollection(input);
  const perPage = input.perPage ?? 100;
  const result = await client
    .request<WordPressResourceEntity[]>({
      method: "GET",
      path: `wp/v2/${config.route}`,
      query: {
        ...buildResourceQuery(input, { page: 1, perPage: 1 }),
        _fields: "id",
      },
    })
    .then(toListResult);
  return {
    target: input.target,
    total: result.pagination.total,
    totalPages: Math.ceil(result.pagination.total / perPage),
    perPage,
  };
}

/** 查询一页资源并可全量导出；仅导出模式跳过预览请求，保留完整可回导字段。 */
export async function listResource(
  client: WordPressClient,
  input: ResourceListInput,
): Promise<ResourceListResult | ResourceExportOnlyResult> {
  const fields = resolveProjection({ fields: input.fields }, [], "full");
  if (input.exportOnly && fields) throw new TypeError("fields requires an inline result.");
  const config = validateCollection(input);
  if (input.page !== undefined) assertPositiveId(input.page, "Page");
  if (input.outputFile !== undefined && input.outputFile.trim().length === 0)
    throw new Error("Resource JSON outputFile must not be blank.");
  if (input.overwrite !== undefined && input.outputFile === undefined)
    throw new Error("Resource JSON overwrite requires outputFile.");
  if (input.exportOnly !== undefined && typeof input.exportOnly !== "boolean")
    throw new Error("exportOnly must be a boolean.");
  if (input.exportOnly && input.outputFile === undefined)
    throw new Error("Resource JSON exportOnly requires outputFile.");
  if (input.exportOnly) return { exportOnly: true, export: await exportResourceJson(client, input) };
  const result = await client
    .request<WordPressResourceEntity[]>({
      method: "GET",
      path: `wp/v2/${config.route}`,
      query: {
        ...buildResourceQuery(input),
        page: input.page,
        per_page: input.perPage,
        _fields: toRestFields(fields),
      },
    })
    .then(toListResult);
  const response: ResourceListResult = {
    items: result.items.map((item) => projectResource(item, fields)),
    pagination: result.pagination,
  };
  if (input.outputFile !== undefined) response.export = await exportResourceJson(client, input);
  return response;
}

/** 按 ID 和可选编辑上下文读取单个资源，拒绝未知上下文，保留原始 Meta 值。 */
export async function getResource(client: WordPressClient, input: ResourceGetInput): Promise<WordPressResourceEntity> {
  const fields = resolveProjection({ fields: input.fields }, [], "full");
  assertPositiveId(input.id, "Resource id");
  if (input.context !== undefined && input.context !== "view" && input.context !== "edit") {
    throw new TypeError("context must be view or edit.");
  }
  return client
    .request<WordPressResourceEntity>({
      method: "GET",
      path: `wp/v2/${getResourceTargetConfig(input.target).route}/${input.id}`,
      query: { context: input.context, _fields: toRestFields(fields) },
    })
    .then((response) => projectResource(response.data, fields));
}

/** 创建单个资源。 */
export async function createResource(
  client: WordPressClient,
  input: ResourceCreateInput,
): Promise<WordPressResourceEntity | MutationReceipt> {
  const full = wantsFullResult(input.detail);
  const body = await buildResourceBody(input.target, input.data);
  if (Object.keys(body).length === 0)
    throw new Error("At least one applicable resource field is required to create a resource.");
  const entity = await client
    .request<WordPressResourceEntity>({
      method: "POST",
      path: `wp/v2/${getResourceTargetConfig(input.target).route}`,
      body,
      query: full ? undefined : { _fields: "id,status" },
    })
    .then((response) => response.data);
  return full ? entity : mutationReceipt("create", entity);
}

/** 更新单个资源。 */
export async function updateResource(
  client: WordPressClient,
  input: ResourceUpdateInput,
): Promise<WordPressResourceEntity | MutationReceipt> {
  const full = wantsFullResult(input.detail);
  assertPositiveId(input.id, "Resource id");
  const body = await buildResourceBody(input.target, input.data);
  if (Object.keys(body).length === 0) throw new Error("No update fields were provided.");
  const entity = await client
    .request<WordPressResourceEntity>({
      method: "POST",
      path: `wp/v2/${getResourceTargetConfig(input.target).route}/${input.id}`,
      body,
      query: full ? undefined : { _fields: "id,status" },
    })
    .then((response) => response.data);
  return full ? entity : mutationReceipt("update", entity, input.id);
}

/** 删除单个资源，并要求 taxonomy 永久删除得到显式确认。 */
export async function deleteResource(
  client: WordPressClient,
  input: ResourceDeleteInput,
): Promise<WordPressResourceEntity | MutationReceipt> {
  const full = wantsFullResult(input.detail);
  assertPositiveId(input.id, "Resource id");
  const config = getResourceTargetConfig(input.target);
  if (config.deleteMode === "force" && input.force !== true) {
    throw new Error("Taxonomy terms do not support trash; set force to true to confirm permanent deletion.");
  }
  const entity = await client
    .request<WordPressResourceEntity>({
      method: "DELETE",
      path: `wp/v2/${config.route}/${input.id}`,
      query: {
        ...(full ? undefined : { _fields: "id,status,deleted,previous.id" }),
        ...{ force: config.deleteMode === "force" ? true : input.force === true },
      },
    })
    .then((response) => response.data);
  return full ? entity : mutationReceipt("delete", entity, input.id);
}

/** 解析并预校验全部批量创建输入及 WordPress 请求体。 */
async function prepareBatchCreateItems(input: ResourceBatchCreateInput): Promise<PreparedBatchCreateEntry[]> {
  const items = await readBatchCreateItems(input);
  const route = getResourceTargetConfig(input.target).route;
  const prepared: PreparedBatchCreateEntry[] = [];
  for (const [index, item] of items.entries()) {
    assertBatchItemHasNoLocalFiles(item.data, index);
    if (item.id !== undefined) assertPositiveId(item.id, `Resource create item ${index + 1} source id`);
    const body = await buildResourceBody(input.target, item.data);
    if (Object.keys(body).length === 0)
      throw new Error(`Resource create item ${index + 1} requires at least one applicable field.`);
    const request: WordPressBatchRequest = {
      method: "POST",
      path: `wp/v2/${route}`,
      query: { _fields: "id,status" },
      body,
    };
    prepared.push({ index, sourceId: item.id, request });
  }
  return prepared;
}

/** 解析并预校验全部批量更新输入及 WordPress 请求体。 */
async function prepareBatchUpdateItems(input: ResourceBatchUpdateInput): Promise<PreparedBatchUpdateEntry[]> {
  const rawItems = await readBatchUpdateItems(input);
  const route = getResourceTargetConfig(input.target).route;
  const seenIds = new Set<number>();
  const prepared: PreparedBatchUpdateEntry[] = [];
  for (const [index, item] of rawItems.entries()) {
    assertBatchItemHasNoLocalFiles(item.data, index);
    const id = item.id;
    assertPositiveId(id, `Resource update item ${index + 1} id`);
    if (seenIds.has(id)) throw new Error(`Duplicate resource update id: ${id}.`);
    seenIds.add(id);
    const body = await buildResourceBody(input.target, item.data);
    if (Object.keys(body).length === 0)
      throw new Error(`Resource update item ${index + 1} requires at least one update field.`);
    const request: WordPressBatchRequest = {
      method: "POST",
      path: `wp/v2/${route}/${id}`,
      query: { _fields: "id,status" },
      body,
    };
    prepared.push({ index, id, request });
  }
  return prepared;
}

/** 通过 WordPress batch v1 分块创建资源，保留中断前已确认的索引及新 ID。 */
export async function batchCreateResources(
  client: WordPressClient,
  input: ResourceBatchCreateInput,
): Promise<ResourceBatchResult> {
  const entries = await prepareBatchCreateItems(input);
  const outcomes = await executeWordPressBatch(
    client,
    entries,
    "Resource batch create",
    (body) => Number.isSafeInteger(body.id) && (body.id as number) > 0,
  );
  const items: ResourceBatchItemResult[] = outcomes.map(({ entry, state, response }) => {
    const base = { index: entry.index, sourceId: entry.sourceId };
    if (state === "succeeded") return { ...base, id: (response!.body as WordPressResourceEntity).id, success: true };
    if (state === "failed")
      return {
        ...base,
        success: false,
        error: normalizeWordPressBatchError(response!, "WordPress batch resource operation failed."),
      };
    return { ...base, success: null, state };
  });
  return summarizeResourceBatch(input.target, items);
}

/** 通过 WordPress batch v1 分块更新资源，未知结果与未执行条目分别返回。 */
export async function batchUpdateResources(
  client: WordPressClient,
  input: ResourceBatchUpdateInput,
): Promise<ResourceBatchResult> {
  const entries = await prepareBatchUpdateItems(input);
  const outcomes = await executeWordPressBatch(
    client,
    entries,
    "Resource batch update",
    (body, entry) => body.id === entry.id,
  );
  const items: ResourceBatchItemResult[] = outcomes.map(({ entry, state, response }) => {
    const base = { index: entry.index, id: entry.id };
    if (state === "succeeded") return { ...base, success: true };
    if (state === "failed")
      return {
        ...base,
        success: false,
        error: normalizeWordPressBatchError(response!, "WordPress batch resource operation failed."),
      };
    return { ...base, success: null, state };
  });
  return summarizeResourceBatch(input.target, items);
}

/** 通过 operation 将统一查询工具分派到计数、列表或单条读取。 */
export async function queryResource(
  client: WordPressClient,
  input: ResourceQueryToolInput,
): Promise<ResourceCountResult | ResourceListResult | ResourceExportOnlyResult | WordPressResourceEntity> {
  if (input.operation === "count") {
    if (input.fields !== undefined) throw new TypeError("fields is not supported for count.");
    if (
      input.id !== undefined ||
      input.context !== undefined ||
      input.page !== undefined ||
      input.outputFile !== undefined ||
      input.exportOnly !== undefined ||
      input.overwrite !== undefined
    ) {
      throw new Error("Resource count accepts only collection filters and perPage.");
    }
    return countResource(client, input);
  }
  if (input.operation === "list") {
    if (input.id !== undefined || input.context !== undefined) {
      throw new Error("Resource list does not accept id or context; use operation=get for a single resource.");
    }
    return listResource(client, input);
  }
  if (input.operation === "get") {
    if (input.id === undefined) throw new Error("Resource get requires id.");
    if (
      input.search !== undefined ||
      input.slug !== undefined ||
      postFilters.some((key) => input[key] !== undefined) ||
      input.include !== undefined ||
      input.parent !== undefined ||
      input.hideEmpty !== undefined ||
      input.page !== undefined ||
      input.perPage !== undefined ||
      input.outputFile !== undefined ||
      input.exportOnly !== undefined ||
      input.overwrite !== undefined
    ) {
      throw new Error("Resource get accepts only target, id, and context query fields.");
    }
    return getResource(client, { target: input.target, id: input.id, context: input.context, fields: input.fields });
  }
  throw new TypeError("operation must be count, list, or get.");
}

/** 根据 data 或批量来源将统一创建工具分派到单条或批量实现。 */
export async function createResources(
  client: WordPressClient,
  input: ResourceCreateToolInput,
): Promise<WordPressResourceEntity | MutationReceipt | ResourceBatchResult> {
  const runtimeInput = input as ResourceCreateToolInput & { data?: ResourceBodyInput; jsonFile?: string };
  const hasData = runtimeInput.data !== undefined;
  const hasBatch = runtimeInput.jsonFile !== undefined;
  if (hasData === hasBatch) throw new Error("Provide data for one resource or jsonFile for a batch, but not both.");
  if (hasData) return createResource(client, runtimeInput as ResourceCreateInput);
  if (runtimeInput.detail !== undefined) throw new Error("detail is supported only for single resource creation.");
  return batchCreateResources(client, runtimeInput as ResourceBatchCreateInput);
}

/** 根据 id/data 或批量来源将统一更新工具分派到单条或批量实现。 */
export async function updateResources(
  client: WordPressClient,
  input: ResourceUpdateToolInput,
): Promise<WordPressResourceEntity | MutationReceipt | ResourceBatchResult> {
  const runtimeInput = input as ResourceUpdateToolInput & { id?: number; data?: ResourceBodyInput; jsonFile?: string };
  const hasSingleField = runtimeInput.id !== undefined || runtimeInput.data !== undefined;
  const hasCompleteSingle = runtimeInput.id !== undefined && runtimeInput.data !== undefined;
  const hasBatch = runtimeInput.jsonFile !== undefined;
  if (hasBatch ? hasSingleField : !hasCompleteSingle) {
    throw new Error("Provide id and data for one resource or jsonFile for a batch, but not both.");
  }
  if (hasCompleteSingle) return updateResource(client, runtimeInput as ResourceUpdateInput);
  if (runtimeInput.detail !== undefined) throw new Error("detail is supported only for single resource updates.");
  return batchUpdateResources(client, runtimeInput as ResourceBatchUpdateInput);
}

/** 批量删除资源，并保留每个 ID 的确认、失败或未知执行状态。 */
async function batchDeleteResources(
  client: WordPressClient,
  input: ResourceDeleteToolInput & { jsonFile: string },
): Promise<ResourceBatchResult> {
  const inputItems = await readBatchDeleteItems(input.jsonFile);
  const ids = inputItems.map((item) => item.id);
  assertUniquePositiveIds(ids, "Resource batch delete ids");
  const config = getResourceTargetConfig(input.target);
  if (config.deleteMode === "force" && input.force !== true) {
    throw new Error("Taxonomy terms do not support trash; set force to true to confirm permanent deletion.");
  }
  const force = config.deleteMode === "force" || input.force === true;
  const entries: PreparedBatchDeleteEntry[] = ids.map((id, index) => ({
    index,
    id,
    request: {
      method: "DELETE",
      path: `wp/v2/${config.route}/${id}`,
      query: { force, _fields: "id,status,deleted,previous.id" },
      body: {},
    },
  }));
  const outcomes = await executeWordPressBatch(client, entries, "Resource batch delete", (body, entry) => {
    const previous = isRecord(body.previous) ? body.previous : {};
    const returnedId = body.id ?? previous.id;
    return returnedId === entry.id && body.deleted !== false;
  });
  const items: ResourceBatchItemResult[] = outcomes.map(({ entry, state, response }) => {
    const base = { index: entry.index, id: entry.id };
    if (state === "succeeded") return { ...base, success: true };
    if (state === "failed")
      return {
        ...base,
        success: false,
        error: normalizeWordPressBatchError(response!, "WordPress batch resource delete failed."),
      };
    return { ...base, success: null, state };
  });
  return summarizeResourceBatch(input.target, items);
}

/** 根据 id 或 jsonFile 将统一删除工具分派到单条或批量实现。 */
export async function deleteResources(
  client: WordPressClient,
  input: ResourceDeleteToolInput,
): Promise<WordPressResourceEntity | MutationReceipt | ResourceBatchResult> {
  const hasSingle = input.id !== undefined;
  const hasBatch = input.jsonFile !== undefined;
  if (hasSingle === hasBatch) throw new Error("Provide exactly one of id or jsonFile for resource deletion.");
  if (hasSingle) {
    return deleteResource(client, {
      target: input.target,
      id: input.id as number,
      force: input.force,
      detail: input.detail,
    });
  }
  if (input.detail !== undefined) throw new Error("detail is supported only for single resource deletion.");
  return batchDeleteResources(client, input as ResourceDeleteToolInput & { jsonFile: string });
}

/** 按互斥执行状态计数，未知或未执行条目不混入失败数。 */
function summarizeResourceBatch(target: ResourceTarget, items: ResourceBatchItemResult[]): ResourceBatchResult {
  return {
    target,
    total: items.length,
    succeeded: items.filter((item) => item.success === true).length,
    failed: items.filter((item) => item.success === false).length,
    unknown: items.filter((item) => item.state === "unknown").length,
    notExecuted: items.filter((item) => item.state === "not_executed").length,
    ...(items.some((item) => item.state === "unknown")
      ? {
          recovery:
            "Unknown entries may have been applied; repeating them can duplicate effects. not_executed entries were not sent.",
        }
      : {}),
    items,
  };
}
