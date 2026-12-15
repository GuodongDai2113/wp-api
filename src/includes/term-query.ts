/** 对应 class-wp-term-query.php 构造器的分类项查询参数。 */
export interface WP_Term_Query_Args {
  /** 限定一个或多个分类法。 */
  taxonomy?: string | string[] | null;
  /** 仅查找关联这些对象的分类项。 */
  object_ids?: number | number[] | string | null;
  /** 排序字段或已命名的元数据条件。 */
  orderby?: string;
  /** 排序方向。 */
  order?: "ASC" | "DESC" | "asc" | "desc";
  /** 是否隐藏未关联对象的分类项。 */
  hide_empty?: boolean | 0 | 1;
  /** 指定分类项编号。 */
  include?: number[] | string;
  /** 排除指定分类项编号。 */
  exclude?: number[] | string;
  /** 排除分类项及其后代。 */
  exclude_tree?: number[] | string;
  /** 结果上限，零或空字符串表示不限。 */
  number?: number | "" | `${number}`;
  /** 跳过的结果数量。 */
  offset?: number;
  /** 返回对象、字段、计数或按编号索引的映射。 */
  fields?:
    | "all"
    | "all_with_object_id"
    | "ids"
    | "tt_ids"
    | "names"
    | "slugs"
    | "count"
    | "id=>parent"
    | "id=>name"
    | "id=>slug";
  /** 精确匹配名称。 */
  name?: string | string[];
  /** 精确匹配别名。 */
  slug?: string | string[];
  /** 关联记录编号。 */
  term_taxonomy_id?: number | number[];
  /** 是否保留具有非空后代的分类项。 */
  hierarchical?: boolean;
  /** 在名称和别名中搜索的文本。 */
  search?: string;
  /** 在名称中模糊匹配的文本。 */
  name__like?: string;
  /** 在描述中模糊匹配的文本。 */
  description__like?: string;
  /** 是否把后代的数量计入父级。 */
  pad_counts?: boolean;
  /** 全部模式解除空项和层级限制。 */
  get?: "all" | "";
  /** 查找指定分类项的后代。 */
  child_of?: number;
  /** 直接父级编号，零表示顶级。 */
  parent?: number;
  /** 是否仅返回没有子项的分类项。 */
  childless?: boolean;
  /** 查询缓存命名空间。 */
  cache_domain?: string;
  /** 是否缓存查询结果。 */
  cache_results?: boolean;
  /** 是否预加载分类项元数据。 */
  update_term_meta_cache?: boolean;
  /** 匹配的元数据键。 */
  meta_key?: string | string[];
  /** 匹配的元数据值。 */
  meta_value?: string | string[] | number;
  /** 元数据值的比较运算符。 */
  meta_compare?: string;
  /** 元数据键的比较运算符。 */
  meta_compare_key?: string;
  /** 比较元数据值前转换的类型。 */
  meta_type?: string;
  /** 比较元数据键前转换的类型。 */
  meta_type_key?: string;
  /** 传给核心元数据查询器的复合条件。 */
  meta_query?: Record<string, unknown> | readonly Record<string, unknown>[];
}
/** 按核心 parse_query 规则解析分类项查询。 */
export class WP_Term_Query {
  /** 补齐默认值并处理参数优先级的查询条件。 */
  readonly query_vars: ReturnType<typeof parseTermQuery>;
  /** 隔离调用方数据并初始化分类项查询。 */
  constructor(args: WP_Term_Query_Args = {}) {
    this.query_vars = parseTermQuery(structuredClone(args));
  }
}
/** 规范数量和偏移量，依次应用直接父级和全部模式的覆盖规则。 */
function parseTermQuery(args: WP_Term_Query_Args) {
  const all = args.get === "all";
  return {
    orderby: "name",
    order: "ASC",
    object_ids: null,
    include: [],
    exclude: [],
    exclude_tree: [],
    fields: "all",
    cache_domain: "core",
    cache_results: true,
    update_term_meta_cache: true,
    ...args,
    taxonomy: args.taxonomy == null ? null : typeof args.taxonomy === "string" ? [args.taxonomy] : args.taxonomy,
    number: Math.abs(Math.trunc(Number(args.number ?? 0))),
    offset: Math.abs(Math.trunc(args.offset ?? 0)),
    child_of: all ? 0 : (args.parent ?? 0) > 0 ? false : (args.child_of ?? 0),
    childless: all ? false : (args.childless ?? false),
    hide_empty: all ? 0 : (args.hide_empty ?? true),
    hierarchical: all ? false : (args.hierarchical ?? true),
    pad_counts: all ? false : (args.pad_counts ?? false),
  };
}
