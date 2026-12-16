import type { WordPressClient } from "../../../core/index.js";
import { assertPositiveId } from "../../../includes/validation.js";
import { projectResource, toRestFields, validateFields } from "../../support/fields.js";
import { getResource as readResource, readResourcePage } from "../../../includes/rest/query.js";
import { collectionFields, validateCollection } from "../../../includes/rest/filters.js";
import type {
  ResourceQueryToolInput,
  ResourceCountResult,
  ResourceListInput,
  ResourceListResult,
  ResourceExportOnlyResult,
  WordPressResourceEntity,
} from "./types.js";
import { exportResourceJson } from "./transfer.js";
import { DEFAULT_PER_PAGE, type ResourceGetInput, type ResourceCountInput } from "./types.js";
/** 将业务操作、文件设置和展示选项留在业务层，仅向核心传递集合参数。 */
function collectionInput(input: ResourceCountInput) {
  const filters = Object.fromEntries(Object.entries(input).filter(([key]) => collectionFields.has(key)));
  return { target: input.target, ...filters };
}

/** 计数只读取一个编号，总页数按工具请求的分页大小计算。 */
export async function countResource(client: WordPressClient, input: ResourceCountInput): Promise<ResourceCountResult> {
  validateCollection(input);
  const size = input.per_page ?? DEFAULT_PER_PAGE;
  const {
    pagination: { total },
  } = await readResourcePage(client, { ...collectionInput(input), page: 1, per_page: 1, _fields: "id" });
  return { target: input.target, total, totalPages: Math.ceil(total / size), perPage: size };
}
/** 详情先请求父字段，再按工具选择的路径返回数据。 */
export async function getResource(client: WordPressClient, input: ResourceGetInput) {
  const fields = validateFields(input);
  const entity = await readResource(client, {
    target: input.target,
    id: input.id,
    context: input.context,
    _fields: toRestFields(fields),
  });
  return projectResource(entity, fields);
}

/** 处理导出选项，仅导出模式不读取预览页。 */
export async function listResource(
  client: WordPressClient,
  input: ResourceListInput,
): Promise<ResourceListResult | ResourceExportOnlyResult> {
  if (input.exportOnly && validateFields(input)) throw new TypeError("fields requires an inline result.");
  if (input.outputFile !== undefined && input.outputFile.trim().length === 0)
    throw new Error("Resource JSON outputFile must not be blank.");
  if (input.overwrite !== undefined && input.outputFile === undefined)
    throw new Error("Resource JSON overwrite requires outputFile.");
  if (input.exportOnly !== undefined && typeof input.exportOnly !== "boolean")
    throw new Error("exportOnly must be a boolean.");
  if (input.exportOnly && input.outputFile === undefined)
    throw new Error("Resource JSON exportOnly requires outputFile.");
  if (input.exportOnly) {
    if (input.page !== undefined) assertPositiveId(input.page, "Page");
    validateCollection(input);
    return { exportOnly: true, export: await exportResourceJson(client, input) };
  }
  const fields = validateFields(input);
  const page = await readResourcePage(client, {
    ...collectionInput(input),
    per_page: input.per_page ?? DEFAULT_PER_PAGE,
    _fields: toRestFields(fields),
  });
  const response: ResourceListResult = { ...page, items: page.items.map((row) => projectResource(row, fields)) };
  if (input.outputFile !== undefined) response.export = await exportResourceJson(client, input);
  return response;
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
      throw new Error("Resource count accepts only collection filters and per_page.");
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
      Object.entries(input).some(([key, value]) => collectionFields.has(key) && value !== undefined) ||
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
