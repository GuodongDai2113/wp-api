import { executeBatch } from "../batch-execution.js";
import { prepareResourceData, type AnyResourceBodyInput } from "./input.js";
import { resolveDeleteForce } from "../../../includes/rest/validation.js";
import { validateHierarchy } from "../../../includes/rest/hierarchy.js";
import { readWriteBatch, validateBatchIds } from "../batch-input.js";
import { isJsonObject, type JsonObject } from "../../../includes/objects.js";
import { getResourceTargetConfig, type ResourceTarget } from "../../../includes/rest/definitions.js";
import { type WordPressClient } from "../../../core/index.js";
import { normalizeWordPressBatchError, type WordPressBatchRequest } from "../../../includes/rest/batch.js";
import { assertPositiveId } from "../../../includes/validation.js";
import {
  MAX_RESOURCE_BATCH_JSON_BYTES,
  type WordPressResourceEntity,
  type ResourceBatchBodyInput,
  type ResourceBatchCreateItem,
  type ResourceBatchUpdateItem,
  type ResourceBatchCreateInput,
  type ResourceBatchUpdateInput,
  type ResourceDeleteToolInput,
  type ResourceBatchItemResult,
  type ResourceBatchResult,
} from "./types.js";
import { assertTaxonomyIds, buildResourceBody } from "../../../includes/rest/validation.js";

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
  "taxonomies",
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

/** 校验批量输入的资源 data 对象基础类型。 */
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

/** 读取并校验批量创建条目。 */
async function readBatchCreateItems(input: ResourceBatchCreateInput): Promise<ResourceBatchCreateItem[]> {
  const values = await readWriteBatch(input, "create", MAX_RESOURCE_BATCH_JSON_BYTES);
  return values.map((value, index) => {
    const label = `Resource batch create item ${index + 1}`;
    assertExactJsonObjectFields(value, new Set(["id", "data"]), label);
    if (value.id !== undefined) assertPositiveId(value.id, `${label} source id`);
    return { id: value.id as number | undefined, data: parseResourceBatchBody(value.data, index) };
  });
}

/** 读取并校验批量更新条目。 */
async function readBatchUpdateItems(input: ResourceBatchUpdateInput): Promise<ResourceBatchUpdateItem[]> {
  const values = await readWriteBatch(input, "update", MAX_RESOURCE_BATCH_JSON_BYTES);
  return values.map((value, index) => {
    const label = `Resource batch update item ${index + 1}`;
    assertExactJsonObjectFields(value, new Set(["id", "data"]), label);
    assertPositiveId(value.id, `${label} id`);
    return { id: value.id, data: parseResourceBatchBody(value.data, index) };
  });
}

/** 解析并预校验全部批量创建输入及 WordPress 请求体。 */
async function prepareBatchCreateItems(input: ResourceBatchCreateInput): Promise<PreparedBatchCreateEntry[]> {
  const items = await readBatchCreateItems(input);
  const route = getResourceTargetConfig(input.target).route;
  const prepared: PreparedBatchCreateEntry[] = [];
  for (const [index, item] of items.entries()) {
    assertBatchItemHasNoLocalFiles(item.data, index);
    if (item.id !== undefined) assertPositiveId(item.id, `Resource create item ${index + 1} source id`);
    const body = buildResourceBody(input.target, await prepareResourceData(input.target, item.data), true);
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
    const body = buildResourceBody(input.target, await prepareResourceData(input.target, item.data));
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
  await validateHierarchy(
    client,
    input.target,
    entries.map((entry) => ({ parent: entry.request.body?.parent as number | undefined })),
  );
  const outcomes = await executeBatch(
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
  await validateHierarchy(
    client,
    input.target,
    entries.map((entry) => ({ id: entry.id, parent: entry.request.body?.parent as number | undefined })),
  );
  const outcomes = await executeBatch(client, entries, "Resource batch update", (body, entry) => body.id === entry.id);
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

/** 批量删除资源，并保留每个 ID 的确认、失败或未知执行状态。 */
export async function batchDeleteResources(
  client: WordPressClient,
  input: ResourceDeleteToolInput & { ids: number[] },
): Promise<ResourceBatchResult> {
  const ids = validateBatchIds(input.ids);
  const config = getResourceTargetConfig(input.target);
  const force = resolveDeleteForce(config, input.force);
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
  const outcomes = await executeBatch(client, entries, "Resource batch delete", (body, entry) => {
    const previous = isJsonObject(body.previous) ? body.previous : {};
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
