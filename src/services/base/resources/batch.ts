import { executeBatch, type BatchEntry } from "../batch-execution.js";
import { prepareResourceData } from "./input.js";
import { resolveDeleteForce, buildResourceBody } from "./write-fields.js";
import { validateHierarchy } from "./hierarchy.js";
import { readWriteBatch, validateBatchIds } from "../batch-input.js";
import { isJsonObject, type JsonObject } from "../../support/objects.js";
import { getResourceTargetConfig } from "./definitions.js";

import { type WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { assertPositiveId } from "../../support/validation.js";
import {
  MAX_RESOURCE_BATCH_JSON_BYTES,
  type ResourceBatchBodyInput,
  type ResourceBatchCreateInput,
  type ResourceBatchUpdateInput,
  type ResourceDeleteToolInput,
  type ResourceBatchResult,
} from "./types.js";

/** 批量 JSON 只接受工具公开的内联字段，禁止逐项读取本地文件。 */
const batchFields = new Set([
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

/** 在读取数据前核对批量条目的两层结构，字段值由统一写入流程检查。 */
function batchData(item: JsonObject, index: number): ResourceBatchBodyInput {
  const label = "Resource batch item " + (index + 1);
  const extra = Object.keys(item).filter((key) => key !== "id" && key !== "data");
  if (extra.length) throw new TypeError(label + " contains unsupported fields: " + extra.join(", "));
  if (!isJsonObject(item.data)) throw new TypeError(label + " data must be a JSON object.");
  const unknown = Object.keys(item.data).filter((key) => !batchFields.has(key));
  if (unknown.length) throw new TypeError(label + " data contains unsupported fields: " + unknown.join(", "));
  return item.data as ResourceBatchBodyInput;
}

/** 批量创建允许来源编号重复，更新要求目标编号唯一。整批通过预检后再提交 SDK。 */
async function writeBatch(
  client: WordPressClient,
  input: ResourceBatchCreateInput | ResourceBatchUpdateInput,
  operation: "create" | "update",
) {
  const values = await readWriteBatch(input, operation, MAX_RESOURCE_BATCH_JSON_BYTES);
  const config = getResourceTargetConfig(input.target);
  const create = operation === "create";
  const seen = new Set<number>();
  const entries: BatchEntry[] = [];
  for (const [index, item] of values.entries()) {
    const { id } = item;
    if (id !== undefined) assertPositiveId(id, "Resource batch item " + (index + 1) + " id");
    if (!create) {
      if (id === undefined) throw new TypeError("Resource update item " + (index + 1) + " requires id.");
      if (seen.has(id)) throw new Error("Duplicate resource update id: " + id);
      seen.add(id);
    }
    const data = await prepareResourceData(input.target, batchData(item, index), config);
    const body = buildResourceBody(config, data, create);
    if (!Object.keys(body).length)
      throw new Error("Resource batch item " + (index + 1) + " requires at least one applicable field.");
    entries.push({
      index,
      ...(create ? { sourceId: id } : { id }),
      /** 集合路径来自 SDK 注册表，创建时不将来源编号拼入路径。 */
      request: {
        method: "POST",
        path: "wp/v2/" + config.route + (create ? "" : "/" + id),
        query: { _fields: "id,status" },
        body,
      },
    });
  }
  await validateHierarchy(
    client,
    input.target,
    entries.map(({ id, request }) => ({ id, parent: request.body?.parent as number | undefined })),
  );
  const outcomes = await executeBatch(
    client,
    entries,
    "Resource batch " + operation,
    (body, entry) => (create ? Number.isSafeInteger(body.id) && Number(body.id) > 0 : body.id === entry.id),
    "WordPress batch resource operation failed.",
  );
  return { target: input.target, ...outcomes };
}

/** 批量创建仅用来源编号关联结果。 */
export function batchCreateResources(client: WordPressClient, input: ResourceBatchCreateInput) {
  return writeBatch(client, input, "create");
}

/** 批量更新按目标编号确认写入。 */
export function batchUpdateResources(client: WordPressClient, input: ResourceBatchUpdateInput) {
  return writeBatch(client, input, "update");
}

/** 批量删除资源，并保留每个 ID 的确认、失败或未知执行状态。 */
export async function batchDeleteResources(
  client: WordPressClient,
  input: ResourceDeleteToolInput & { ids: number[] },
): Promise<ResourceBatchResult> {
  const ids = validateBatchIds(input.ids);
  const config = getResourceTargetConfig(input.target);
  const force = resolveDeleteForce(config, input.force);
  const entries: BatchEntry[] = ids.map((id, index) => ({
    index,
    id,
    request: {
      method: "DELETE",
      path: `wp/v2/${config.route}/${id}`,
      query: { force, _fields: "id,status,deleted,previous.id" },
      body: {},
    },
  }));
  const outcomes = await executeBatch(
    client,
    entries,
    "Resource batch delete",
    (body, entry) => {
      const previous = isJsonObject(body.previous) ? body.previous : {};
      // 和 SDK 单条删除一致，永久删除须有匹配的快照，回收须有明确的状态。
      const entity = force ? previous : body;
      const type = entity[config.type === "post" ? "type" : "taxonomy"];
      if (type !== undefined && type !== config.wpName) return false;
      return (
        entity.id === entry.id &&
        (force ? body.deleted === true : body.deleted === undefined && body.status === "trash")
      );
    },
    "WordPress batch resource delete failed.",
  );
  return { target: input.target, ...outcomes };
}
