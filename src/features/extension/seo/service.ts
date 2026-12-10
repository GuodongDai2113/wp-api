import { toListResult, type Pagination } from "../../support/response.js";
import { readJsonObjectArrayFile, writeJsonFileAtomically, type JsonObject } from "../../support/files/json.js";
import { compactObject } from "../../support/objects.js";
import { forEachDynamicPage } from "../../support/pagination.js";
import { getResourceConfig, type ResourceName } from "../../base/resources/definitions.js";
import type { QueryParameters, WordPressClient } from "../../../core/index.js";
import {
  executeWordPressBatch,
  isInvalidWordPressPageNumberError,
  normalizeWordPressBatchError,
  type WordPressBatchError
} from "../../../mcp/support/wordpress.js";
import { assertPerPage, assertPositiveId, assertUniquePositiveIds } from "../../../mcp/support/validation.js";

/** SEO 批量导入导出 JSON 文件允许占用的最大字节数。 */
const MAX_SEO_JSON_BYTES = 25 * 1024 * 1024;

/** WordPress SEO 实体中当前工具读取的最小字段集合。 */
interface SeoResourceEntity {
  /** WordPress 资源 ID。 */
  id?: number;
  /** 已通过 REST 暴露的 WordPress meta。 */
  meta?: Record<string, unknown>;
  /** 允许保留 WordPress 返回的其他资源字段。 */
  [key: string]: unknown;
}

/** Rank Math SEO 单条更新对象，也是批量 JSON 数组的元素格式。 */
export interface ResourceSeoUpdateItem {
  /** 要更新的资源 ID。 */
  id: number;
  /** Rank Math SEO 标题，空字符串表示清空。 */
  title?: string;
  /** Rank Math SEO 描述，空字符串表示清空。 */
  description?: string;
  /** Rank Math 焦点关键词，空字符串表示清空。 */
  focusKeyword?: string;
}

/** SEO 统一查询工具输入。 */
export interface ResourceSeoQueryInput {
  /** 查询操作；list 返回分页列表，get 按 ID 返回单条。 */
  operation: "list" | "get";
  /** 要查询的 WordPress 资源类型。 */
  resource: ResourceName;
  /** get 操作必填的资源 ID。 */
  id?: number;
  /** list 操作可选的全文搜索文本。 */
  search?: string;
  /** list 操作可选的资源状态。 */
  status?: string;
  /** list 操作当前页码。 */
  page?: number;
  /** list 操作每页条数。 */
  perPage?: number;
  /** list 操作可选的资源 ID 白名单。 */
  include?: number[];
  /** list 操作可选的全量 JSON 输出路径。 */
  outputFile?: string;
  /** 是否仅导出全部匹配记录。 */
  exportOnly?: boolean;
  /** 是否原子替换已有输出文件。 */
  overwrite?: boolean;
}

/** SEO 统一更新工具输入；单条字段与批量 JSON 文件互斥。 */
export interface ResourceSeoUpdateInput {
  /** 要更新的 WordPress 资源类型。 */
  resource: ResourceName;
  /** 单条更新的资源 ID。 */
  id?: number;
  /** 单条更新的 SEO 标题。 */
  title?: string;
  /** 单条更新的 SEO 描述。 */
  description?: string;
  /** 单条更新的焦点关键词。 */
  focusKeyword?: string;
  /** 批量更新对象数组 JSON 文件。 */
  jsonFile?: string;
}

/** Rank Math SEO 工具返回的稳定结构。 */
export interface ResourceSeoPayload {
  /** 实际返回或请求的资源 ID。 */
  id: number;
  /** 对应的资源类型。 */
  resource: ResourceName;
  /** Rank Math SEO 标题。 */
  rank_math_title: string;
  /** Rank Math SEO 描述。 */
  rank_math_description: string;
  /** Rank Math 焦点关键词。 */
  rank_math_focus_keyword: string;
}

/** SEO JSON 全量导出结果。 */
export interface ResourceSeoExportResult {
  /** JSON 文件绝对路径。 */
  file_path: string;
  /** 实际导出的对象数。 */
  rows: number;
  /** 实际读取的分页数。 */
  totalPages: number;
  /** JSON 文件的 UTF-8 字节数。 */
  bytes: number;
  /** JSON 文件内容的 SHA-256。 */
  sha256: string;
}

/** SEO 仅导出模式返回结构。 */
export interface ResourceSeoExportOnlyResult {
  /** 标记本次调用没有查询内联预览。 */
  exportOnly: true;
  /** 实际写出的 JSON 文件信息。 */
  export: ResourceSeoExportResult;
}

/** SEO 列表工具返回结果。 */
export interface ResourceSeoListResult {
  /** 当前分页内的 SEO 记录。 */
  items: ResourceSeoPayload[];
  /** 当前查询的 WordPress 分页信息。 */
  pagination: Pagination;
  /** 可选全量 JSON 导出信息。 */
  export?: ResourceSeoExportResult;
}

/** SEO 批量更新中的规范化失败信息。 */
export type ResourceSeoBatchError = WordPressBatchError;

/** SEO 批量更新单项结果。 */
export interface ResourceSeoBatchItemResult {
  /** 原始输入中的零基索引。 */
  index: number;
  /** 输入记录 ID。 */
  id: number;
  /** 当前记录是否更新成功。 */
  success: boolean | null;
  /** 未知或尚未执行时的执行状态。 */
  state?: "unknown" | "not_executed";
  /** 更新成功后的稳定 SEO 字段。 */
  seo?: ResourceSeoPayload;
  /** 更新失败后的规范化错误。 */
  error?: ResourceSeoBatchError;
}

/** SEO 批量更新汇总结果。 */
export interface ResourceSeoBatchUpdateResult {
  /** 本次更新使用的资源类型。 */
  resource: ResourceName;
  /** 输入记录总数。 */
  total: number;
  /** 成功记录数。 */
  succeeded: number;
  /** 失败记录数。 */
  failed: number;
  /** 已发送但未能确认结果的条目数。 */
  unknown: number;
  /** 中断后没有发送的条目数。 */
  notExecuted: number;
  /** 结果未知时的恢复提示。 */
  recovery?: string;
  /** 与输入顺序一致的逐项结果。 */
  items: ResourceSeoBatchItemResult[];
}

/** 从 WordPress 实体中提取稳定的 Rank Math SEO 返回结构。 */
function extractResourceSeo(resource: ResourceName, entity: SeoResourceEntity, requestedId: number): ResourceSeoPayload {
  const meta = entity.meta ?? {};
  return {
    id: typeof entity.id === "number" ? entity.id : requestedId,
    resource,
    rank_math_title: String(meta.rank_math_title ?? ""),
    rank_math_description: String(meta.rank_math_description ?? ""),
    rank_math_focus_keyword: String(meta.rank_math_focus_keyword ?? "")
  };
}

/** 将稳定 SEO 返回结构转换为可直接批量更新的统一 JSON 对象。 */
function createSeoTransferItem(payload: ResourceSeoPayload): ResourceSeoUpdateItem {
  return {
    id: payload.id,
    title: payload.rank_math_title,
    description: payload.rank_math_description,
    focusKeyword: payload.rank_math_focus_keyword
  };
}

/** 把 MCP SEO 更新字段映射为 WordPress REST meta 请求体。 */
function buildSeoMeta(item: ResourceSeoUpdateItem): Record<string, string> {
  if (item.title === undefined && item.description === undefined && item.focusKeyword === undefined) {
    throw new Error(`SEO update for id ${item.id} requires at least one SEO field.`);
  }
  return compactObject({
    rank_math_title: item.title,
    rank_math_description: item.description,
    rank_math_focus_keyword: item.focusKeyword
  }) as Record<string, string>;
}

/** 构造 SEO 列表查询，并可覆盖分页窗口。 */
function buildSeoListQuery(input: ResourceSeoQueryInput, pagination?: { page: number; perPage: number }): QueryParameters {
  return compactObject({
    search: input.search,
    status: input.status,
    page: pagination?.page ?? input.page,
    per_page: pagination?.perPage ?? input.perPage,
    include: input.include?.join(","),
    _fields: "id,meta"
  }) as QueryParameters;
}

/** 校验 JSON 对象只包含允许字段。 */
function assertExactFields(value: JsonObject, allowed: ReadonlySet<string>, label: string): void {
  const unknown = Object.keys(value).filter((field) => !allowed.has(field));
  if (unknown.length > 0) throw new Error(`${label} contains unsupported fields: ${unknown.join(", ")}.`);
}

/** 从对象数组 JSON 文件读取并校验 SEO 更新记录。 */
async function readSeoJsonItems(jsonFile: string): Promise<ResourceSeoUpdateItem[]> {
  const values = await readJsonObjectArrayFile(jsonFile, { label: "SEO batch JSON file", maxBytes: MAX_SEO_JSON_BYTES, minItems: 1 });
  const seenIds = new Set<number>();
  return values.map((value, index) => {
    const label = `SEO batch item ${index + 1}`;
    assertExactFields(value, new Set(["id", "title", "description", "focusKeyword"]), label);
    assertPositiveId(value.id, `${label} id`);
    for (const field of ["title", "description", "focusKeyword"] as const) {
      if (value[field] !== undefined && typeof value[field] !== "string") throw new Error(`${label}.${field} must be a string.`);
    }
    const item = value as unknown as ResourceSeoUpdateItem;
    buildSeoMeta(item);
    if (seenIds.has(item.id)) throw new Error(`Duplicate SEO item id: ${item.id}.`);
    seenIds.add(item.id);
    return item;
  });
}

/** 校验 SEO 列表查询参数。 */
function validateSeoListInput(input: ResourceSeoQueryInput): void {
  if (getResourceConfig(input.resource).type === "taxonomy" && input.status !== undefined) throw new Error("Taxonomy resource queries do not support status.");
  if (input.page !== undefined) assertPositiveId(input.page, "Page");
  assertPerPage(input.perPage);
  assertUniquePositiveIds(input.include, "Include");
  if (input.outputFile !== undefined && input.outputFile.trim().length === 0) throw new Error("SEO JSON outputFile must not be blank.");
  if (input.overwrite !== undefined && input.outputFile === undefined) throw new Error("SEO JSON overwrite requires outputFile.");
  if (input.exportOnly && input.outputFile === undefined) throw new Error("SEO JSON exportOnly requires outputFile.");
}

/** 将全部匹配 SEO 记录导出为可直接批量更新的 JSON 对象数组。 */
async function exportSeoJson(client: WordPressClient, input: ResourceSeoQueryInput): Promise<ResourceSeoExportResult> {
  const config = getResourceConfig(input.resource);
  const transferItems: ResourceSeoUpdateItem[] = [];
  const firstPage = await client.request<SeoResourceEntity[]>({
    method: "GET",
    path: `wp/v2/${config.route}`,
    query: buildSeoListQuery(input, { page: 1, perPage: 100 })
  }).then(toListResult);
  const totalPages = await forEachDynamicPage({
    firstPage,
    loadPage: (page) => client.request<SeoResourceEntity[]>({
      method: "GET",
      path: `wp/v2/${config.route}`,
      query: buildSeoListQuery(input, { page, perPage: 100 })
    }).then(toListResult),
    consumePage: async (items) => {
      transferItems.push(...items.map((entity) => createSeoTransferItem(extractResourceSeo(input.resource, entity, entity.id ?? 0))));
    },
    isTerminalPageError: isInvalidWordPressPageNumberError
  });
  const serializedBytes = Buffer.byteLength(`${JSON.stringify(transferItems, null, 2)}\n`, "utf8");
  if (serializedBytes > MAX_SEO_JSON_BYTES) throw new Error(`SEO JSON export exceeds ${MAX_SEO_JSON_BYTES} bytes; narrow the query before exporting.`);
  const exported = await writeJsonFileAtomically({ outputFile: input.outputFile as string, value: transferItems, overwrite: input.overwrite, label: "SEO JSON" });
  return { file_path: exported.filePath, rows: transferItems.length, totalPages, bytes: exported.bytes, sha256: exported.sha256 };
}

/** 读取指定资源的 Rank Math SEO 字段。 */
async function getResourceSeo(client: WordPressClient, resource: ResourceName, id: number): Promise<ResourceSeoPayload> {
  assertPositiveId(id, "Resource id");
  const config = getResourceConfig(resource);
  const entity = await client.request<SeoResourceEntity>({
    method: "GET",
    path: `wp/v2/${config.route}/${id}`,
    query: { _fields: "id,meta" }
  }).then((response) => response.data);
  return extractResourceSeo(resource, entity, id);
}

/** 查询单条或分页 SEO 数据，并可生成可回导的 JSON 文件。 */
export async function queryResourceSeo(
  client: WordPressClient,
  input: ResourceSeoQueryInput
): Promise<ResourceSeoPayload | ResourceSeoListResult | ResourceSeoExportOnlyResult> {
  if (input.operation === "get") {
    if (input.id === undefined) throw new Error("SEO get requires id.");
    if ([input.search, input.status, input.page, input.perPage, input.include, input.outputFile, input.exportOnly, input.overwrite].some((value) => value !== undefined)) {
      throw new Error("SEO get accepts only resource and id query fields.");
    }
    return getResourceSeo(client, input.resource, input.id);
  }
  if (input.operation !== "list") throw new TypeError("operation must be list or get.");
  if (input.id !== undefined) throw new Error("SEO list does not accept id; use operation=get.");
  validateSeoListInput(input);
  if (input.exportOnly) return { exportOnly: true, export: await exportSeoJson(client, input) };
  const config = getResourceConfig(input.resource);
  const result = await client.request<SeoResourceEntity[]>({
    method: "GET",
    path: `wp/v2/${config.route}`,
    query: buildSeoListQuery(input)
  }).then(toListResult);
  const response: ResourceSeoListResult = {
    items: result.items.map((entity) => extractResourceSeo(input.resource, entity, entity.id ?? 0)),
    pagination: result.pagination
  };
  if (input.outputFile !== undefined) response.export = await exportSeoJson(client, input);
  return response;
}

/** 更新指定资源的 Rank Math SEO 字段。 */
async function updateSingleResourceSeo(client: WordPressClient, resource: ResourceName, item: ResourceSeoUpdateItem): Promise<ResourceSeoPayload> {
  assertPositiveId(item.id, "Resource id");
  const config = getResourceConfig(resource);
  const entity = await client.request<SeoResourceEntity>({
    method: "POST",
    path: `wp/v2/${config.route}/${item.id}`,
    body: { meta: buildSeoMeta(item) }
  }).then((response) => response.data);
  return extractResourceSeo(resource, entity, item.id);
}

/** 分块更新 SEO 并保留部分失败、未知与未执行状态。 */
async function batchUpdateResourceSeo(client: WordPressClient, resource: ResourceName, jsonFile: string): Promise<ResourceSeoBatchUpdateResult> {
  const items = await readSeoJsonItems(jsonFile);
  const config = getResourceConfig(resource);
  const prepared = items.map((item, index) => ({ item, index, request: {
    method: "POST" as const, path: `/wp/v2/${config.route}/${item.id}`, query: { _fields: "id,meta" }, body: { meta: buildSeoMeta(item) }
  } }));
  const outcomes = await executeWordPressBatch(client, prepared, "SEO batch update",
    (body, entry) => body.id === entry.item.id && typeof body.meta === "object" && body.meta !== null && !Array.isArray(body.meta));
  const results: ResourceSeoBatchItemResult[] = outcomes.map(({ entry, state, response }) => {
    const base = { index: entry.index, id: entry.item.id };
    if (state === "succeeded") return { ...base, success: true, seo: extractResourceSeo(resource, response!.body as SeoResourceEntity, entry.item.id) };
    if (state === "failed") return { ...base, success: false, error: normalizeWordPressBatchError(response!, "WordPress batch item update failed.") };
    return { ...base, success: null, state };
  });
  return { resource, total: results.length,
    succeeded: results.filter((item) => item.success === true).length,
    failed: results.filter((item) => item.success === false).length,
    unknown: results.filter((item) => item.state === "unknown").length,
    notExecuted: results.filter((item) => item.state === "not_executed").length,
    ...(results.some((item) => item.state === "unknown") ? { recovery: "Unknown entries may have been applied; repeating them can duplicate effects. not_executed entries were not sent." } : {}),
    items: results };
}

/** 根据单条字段或 jsonFile 统一执行 SEO 更新。 */
export async function updateResourceSeo(
  client: WordPressClient,
  input: ResourceSeoUpdateInput
): Promise<ResourceSeoPayload | ResourceSeoBatchUpdateResult> {
  const hasSingle = input.id !== undefined || input.title !== undefined || input.description !== undefined || input.focusKeyword !== undefined;
  const hasBatch = input.jsonFile !== undefined;
  if (hasSingle === hasBatch) throw new Error("Provide single SEO fields or jsonFile for a batch, but not both.");
  if (hasBatch) return batchUpdateResourceSeo(client, input.resource, input.jsonFile as string);
  if (input.id === undefined) throw new Error("Single SEO update requires id.");
  return updateSingleResourceSeo(client, input.resource, {
    id: input.id,
    title: input.title,
    description: input.description,
    focusKeyword: input.focusKeyword
  });
}
