import { toListResult, type ListResult } from "./response.js";
import { getResourceTargetConfig } from "./definitions.js";
import type { WordPressClient } from "../../core/index.js";
import { assertPositiveId } from "../validation.js";
import { type ResourceGetInput, type ResourceListInput, type WordPressResourceEntity } from "./types.js";
import { collectionFields, validateCollection, buildResourceQuery } from "./filters.js";
/** 按集合字段清单校验并生成 REST 参数。 */
export function prepareResourcePage(input: ResourceListInput) {
  for (const key of Object.keys(input)) {
    if (key !== "target" && key !== "_fields" && !collectionFields.has(key))
      throw new TypeError("Unsupported REST query field: " + key);
  }
  const config = validateCollection(input);
  if (input.page !== undefined) assertPositiveId(input.page, "Page");
  const query = {
    ...buildResourceQuery(input, { page: input.page, per_page: input.per_page }),
    /** 仅请求指定的 REST 字段。 */
    _fields: input._fields,
  };
  return { path: `wp/v2/${config.route}`, query };
}

/** 根据已校验的请求读取一页数据，并保留原始响应字段。 */
export async function executeResourcePage(
  client: WordPressClient,
  request: ReturnType<typeof prepareResourcePage>,
): Promise<ListResult<WordPressResourceEntity>> {
  const { path, query } = request;
  return client.request<WordPressResourceEntity[]>({ method: "GET", path, query }).then(toListResult);
}

/** 校验并读取单页 REST 集合。 */
export async function readResourcePage(client: WordPressClient, input: ResourceListInput) {
  return executeResourcePage(client, prepareResourcePage(input));
}

/** 按 ID 和可选编辑上下文读取单个资源，拒绝未知上下文，保留原始 Meta 值。 */
export async function getResource(client: WordPressClient, input: ResourceGetInput): Promise<WordPressResourceEntity> {
  assertPositiveId(input.id, "Resource id");
  if (input.context !== undefined && input.context !== "view" && input.context !== "edit") {
    throw new TypeError("context must be view or edit.");
  }
  return client
    .request<WordPressResourceEntity>({
      method: "GET",
      path: `wp/v2/${getResourceTargetConfig(input.target).route}/${input.id}`,
      query: { context: input.context, _fields: input._fields },
    })
    .then((response) => response.data);
}
