import { projectResource, resolveProjection, toRestFields } from "../../support/projection.js";
import { toListResult } from "../../support/response.js";
import { getResourceTargetConfig } from "./definitions.js";
import { type WordPressClient } from "../../../core/index.js";
import { assertPositiveId } from "../../support/validation.js";
import {
  type WordPressResourceEntity,
  DEFAULT_PER_PAGE,
  type ResourceCountInput,
  type ResourceListInput,
  type ResourceGetInput,
  type ResourceQueryToolInput,
  type ResourceCountResult,
  type ResourceExportOnlyResult,
  type ResourceListResult,
} from "./types.js";
import { postFilters, validateCollection, buildResourceQuery } from "./filters.js";
import { exportResourceJson } from "./transfer.js";

/** 仅请求一个资源 ID 获取总数，再按调用方指定的分页大小计算总页数。 */
export async function countResource(client: WordPressClient, input: ResourceCountInput): Promise<ResourceCountResult> {
  const config = validateCollection(input);
  const perPage = input.perPage ?? DEFAULT_PER_PAGE;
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
        per_page: input.perPage ?? DEFAULT_PER_PAGE,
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
      (["order", "orderBy", "exclude", "post"] as const).some((key) => input[key] !== undefined) ||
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
