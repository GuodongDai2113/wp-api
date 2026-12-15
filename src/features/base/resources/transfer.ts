import { toListResult, type Pagination } from "../../support/response.js";
import { compactObject } from "../../support/objects.js";
import { writeJsonArrayAtomically } from "../../support/files/json.js";
import { getResourceTargetConfig, type ResourceTarget } from "./definitions.js";
import { type WordPressClient } from "../../../core/index.js";
import { assertPositiveId } from "../../support/validation.js";
import {
  MAX_RESOURCE_BATCH_JSON_BYTES,
  type WordPressResourceEntity,
  type ResourceListInput,
  type ResourceBatchBodyInput,
  type ResourceBatchUpdateItem,
  type ResourceExportResult,
} from "./types.js";
import { isRecord } from "./validation.js";
import { buildResourceQuery } from "./filters.js";

/** 导出元数据副本，并调用资源注册时提供的转换 Hook。 */
function exportResourceMeta(target: ResourceTarget, meta: unknown): Record<string, unknown> | undefined {
  if (!isRecord(meta)) return undefined;
  const copy = structuredClone(meta);
  return getResourceTargetConfig(target).exportMeta?.(copy) ?? copy;
}

/** 只导出可回写的原始文本，拒绝将渲染结果当作编辑源。 */
function extractEditableText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value === undefined) return undefined;
  if (isRecord(value) && typeof value.raw === "string") return value.raw;
  throw new Error("Transfer requires raw editable text; rendered content cannot be re-imported safely.");
}

/** 把 WordPress 实体转换为可直接批量更新、也可作为创建来源的统一 JSON 对象。 */
function createResourceTransferItem(entity: WordPressResourceEntity, target: ResourceTarget): ResourceBatchUpdateItem {
  assertPositiveId(entity.id, "Exported resource id");
  const { categoryField, tagField, hierarchical, supportsMenuOrder, taxonomies } = getResourceTargetConfig(target);
  const tags = tagField ? entity[tagField] : undefined;
  const categories = categoryField ? entity[categoryField] : undefined;
  const associations = Object.entries(taxonomies ?? {})
    .filter(([, field]) => Array.isArray(entity[field]))
    .map(([name, field]) => [name, entity[field]]);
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
          /** 保留动态分类法关联，缺失字段不触发清空。 */
          taxonomies: associations.length ? Object.fromEntries(associations) : undefined,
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
export async function exportResourceJson(
  client: WordPressClient,
  input: ResourceListInput,
): Promise<ResourceExportResult> {
  const config = getResourceTargetConfig(input.target);
  const seen = new Set<number>();
  let pagesRead = 0;
  /** 使用稳定排序逐页读取；数量、页数或编号发生冲突时拒绝交付不完整结果。 */
  async function* rows() {
    let expected: Pagination | undefined;
    for (let page = 1; ; page++) {
      const result = await client
        .request<WordPressResourceEntity[]>({
          method: "GET",
          path: `wp/v2/${config.route}`,
          query: buildResourceQuery(
            { ...input, orderBy: input.orderBy ?? "id", order: input.order ?? (input.orderBy ? undefined : "asc") },
            { page, perPage: 100 },
            true,
          ),
        })
        .then(toListResult);
      expected ??= result.pagination;
      if (expected.total > 0 && (expected.totalPages < 1 || expected.totalPages > expected.total))
        throw new Error("Incomplete resource export: inconsistent pagination headers.");
      if (result.pagination.total !== expected.total || result.pagination.totalPages !== expected.totalPages)
        throw new Error("Resource pagination changed during export. Retry from page one.");
      if (!result.items.length && expected.total > 0) throw new Error("Incomplete resource export.");
      for (const entity of result.items) {
        assertPositiveId(entity.id, "Exported ID");
        if (seen.has(entity.id)) throw new Error("Duplicate resource ID during export: " + entity.id);
        seen.add(entity.id);
        yield createResourceTransferItem(entity, input.target);
      }
      if (result.items.length) pagesRead++;
      if (page >= expected.totalPages) break;
    }
    if (seen.size !== expected.total) throw new Error("Incomplete resource export: unexpected row count.");
  }
  const exported = await writeJsonArrayAtomically(
    { outputFile: input.outputFile!, overwrite: input.overwrite, label: "Resource JSON" },
    rows(),
    MAX_RESOURCE_BATCH_JSON_BYTES,
  );
  return {
    file_path: exported.filePath,
    rows: seen.size,
    totalPages: pagesRead,
    bytes: exported.bytes,
    sha256: exported.sha256,
  };
}
