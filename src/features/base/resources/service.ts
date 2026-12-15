import { isBatchWrite } from "../../support/batch-input.js";
import { type WordPressClient } from "../../../core/index.js";
import {
  type WordPressResourceEntity,
  type ResourceBatchCreateInput,
  type ResourceBatchUpdateInput,
  type ResourceCreateToolInput,
  type ResourceUpdateToolInput,
  type ResourceDeleteToolInput,
  type ResourceBatchResult,
} from "./types.js";
import { createResource, updateResource, deleteResource } from "./mutation.js";
import { batchCreateResources, batchUpdateResources, batchDeleteResources } from "./batch.js";

/** 保留原有公共入口，具体业务分别由查询、写入和批量模块负责。 */
export {
  type WordPressResourceEntity,
  POST_ORDER_FIELDS,
  TERM_ORDER_FIELDS,
  type ResourceQueryInput,
  type ResourceCountInput,
  type ResourceListInput,
  type ResourceGetInput,
  type ResourceQueryToolInput,
  type PostResourceBodyInput,
  type TaxonomyResourceBodyInput,
  type ResourceBodyInput,
  type ResourceCreateInput,
  type ResourceUpdateInput,
  type ResourceDeleteInput,
  type PostResourceBatchBodyInput,
  type TaxonomyResourceBatchBodyInput,
  type ResourceBatchBodyInput,
  type ResourceBatchCreateItem,
  type ResourceBatchUpdateItem,
  type ResourceBatchCreateInput,
  type ResourceBatchUpdateInput,
  type ResourceCreateToolInput,
  type ResourceUpdateToolInput,
  type ResourceDeleteToolInput,
  type ResourceCountResult,
  type ResourceExportResult,
  type ResourceExportOnlyResult,
  type ResourceListResult,
  type ResourceBatchItemResult,
  type ResourceBatchResult,
} from "./types.js";
export { countResource, listResource, getResource, queryResource } from "./query.js";
export { createResource, updateResource, deleteResource } from "./mutation.js";
export { batchCreateResources, batchUpdateResources } from "./batch.js";

/** 根据 data 或批量来源将统一创建工具分派到单条或批量实现。 */
export async function createResources(
  client: WordPressClient,
  input: ResourceCreateToolInput,
): Promise<WordPressResourceEntity | ResourceBatchResult> {
  if (!isBatchWrite(input)) {
    if (!("data" in input) || input.data === undefined) throw new Error("Single create requires data.");
    return createResource(client, input);
  }
  return batchCreateResources(client, input as ResourceBatchCreateInput);
}

/** 根据 id/data 或批量来源将统一更新工具分派到单条或批量实现。 */
export async function updateResources(
  client: WordPressClient,
  input: ResourceUpdateToolInput,
): Promise<WordPressResourceEntity | ResourceBatchResult> {
  if (!isBatchWrite(input)) {
    if (!("id" in input) || input.id === undefined || input.data === undefined)
      throw new Error("Single update requires id and data.");
    return updateResource(client, input);
  }
  return batchUpdateResources(client, input as ResourceBatchUpdateInput);
}

/** 根据 id 或 ids 将统一删除工具分派到单条或批量实现。 */
export async function deleteResources(
  client: WordPressClient,
  input: ResourceDeleteToolInput,
): Promise<WordPressResourceEntity | ResourceBatchResult> {
  const hasSingle = input.id !== undefined;
  const hasBatch = input.ids !== undefined;
  if ("jsonFile" in input || hasSingle === hasBatch)
    throw new Error("Provide exactly one of id or ids for resource deletion.");
  if (hasSingle) {
    return deleteResource(client, {
      target: input.target,
      id: input.id as number,
      force: input.force,
    });
  }
  return batchDeleteResources(client, input as ResourceDeleteToolInput & { ids: number[] });
}
