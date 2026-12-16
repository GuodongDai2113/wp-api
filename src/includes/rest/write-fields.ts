import type { PostResourceBodyInput, TaxonomyResourceBodyInput } from "./types.js";
import { isJsonObject } from "../objects.js";

/** 文章写入字段和端点选择参数。 */
export interface PostWriteFields extends PostResourceBodyInput {
  /** 目标文章类型，默认使用普通文章。 */
  post_type?: string;
}
/** 原生对象更新必须指定目标文章编号。 */
export interface PostUpdateFields extends PostWriteFields {
  /** 要更新的文章编号。 */
  ID: number;
}

/** 分类项写入允许在对象中指定分类法。 */
export interface TermWriteFields extends TaxonomyResourceBodyInput {
  /** 目标分类法标识。 */
  taxonomy?: string;
}

/** 原生对象更新必须指定分类项编号。 */
export interface TermUpdateFields extends TermWriteFields {
  /** 要更新的分类项编号。 */
  term_id: number;
}

/** 从唯一的写入对象中读取目标标识。 */
function endpoint(field: unknown, defaultType: string) {
  if (field === undefined) return defaultType;
  if (typeof field !== "string" || !field) throw new TypeError("Invalid resource type.");
  return field;
}

/** 拆分原生文章类型与文章字段。 */
export function normalizePostWrite(input: PostWriteFields) {
  if (!isJsonObject(input)) throw new TypeError("Expected post data.");
  const { post_type, ...data } = input;
  return { type: endpoint(post_type, "post"), data };
}

/** 拆分原生分类法与分类项字段。 */
export function normalizeTermWrite(input: TermWriteFields) {
  if (!isJsonObject(input)) throw new TypeError("Expected term data.");
  const { taxonomy, ...data } = input;
  return { type: endpoint(taxonomy, "category"), data };
}
