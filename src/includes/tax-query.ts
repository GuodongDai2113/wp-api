/** 分类项匹配字段。 */
type TaxField = "term_id" | "term_taxonomy_id" | "slug" | "name";
/** 单层分类匹配条件。 */
export interface WP_Tax_Query_Clause {
  /** 分类法标识。 */
  taxonomy?: string;
  /** 用于匹配分类项的字段。 */
  field?: TaxField;
  /** 单个匹配值或多个匹配值。 */
  terms?: string | number | readonly (string | number)[];
  /** 分类项之间的匹配运算符。 */
  operator?: "IN" | "NOT IN" | "AND" | "EXISTS" | "NOT EXISTS";
  /** 是否包含层级分类法下的子项。 */
  include_children?: boolean;
}
/** 将 PHP 混合数组中的逻辑关系和有序条件分开表示。 */
export interface WP_Tax_Query_Group {
  /** 同级条件间的关系。 */
  relation?: "AND" | "OR" | "and" | "or";
  /** 按输入顺序保留条件与嵌套组。 */
  clauses: readonly (WP_Tax_Query_Clause | WP_Tax_Query_Group)[];
}
/** 普通数组默认使用交集，显式分组允许指定并集。 */
export type WP_Tax_Query_Args = WP_Tax_Query_Group["clauses"] | WP_Tax_Query_Group;
/** 核心默认值补全后的条件。 */
type Clause = Required<Omit<WP_Tax_Query_Clause, "terms">> & {
  /** 统一转换为数组的匹配值。 */
  terms: (string | number)[];
};
/** 对应 class-wp-tax-query.php 的分类条件树及其扁平摘要。 */
export class WP_Tax_Query {
  /** 同组条件连接方式。 */
  readonly relation: "AND" | "OR";
  /** 本层规范化条件和子组。 */
  readonly queries: (Clause | WP_Tax_Query)[] = [];
  /** 各分类法首次出现的字段和首组非空匹配值。 */
  readonly queried_terms: Record<string, Partial<Pick<Clause, "field" | "terms">>> = Object.create(null);

  /** 深度优先解析嵌套条件，排除条件不计入查询摘要。 */
  constructor(input: WP_Tax_Query_Args = []) {
    const group = "clauses" in input ? input : { clauses: input };
    this.relation = group.relation?.toUpperCase() === "OR" ? "OR" : "AND";
    for (const item of group.clauses) {
      if ("clauses" in item) {
        const child = new WP_Tax_Query(item);
        if (child.queries.length) this.queries.push(child);
        for (const [taxonomy, summary] of Object.entries(child.queried_terms)) this.remember(taxonomy, summary);
        continue;
      }
      const { taxonomy = "", field = "term_id", operator = "IN", include_children = true, terms = [] } = item;
      const clause = {
        taxonomy,
        field,
        operator,
        include_children,
        terms: typeof terms === "object" ? [...terms] : [terms],
      };
      this.queries.push(clause);
      if (taxonomy && operator !== "NOT IN") this.remember(taxonomy, clause);
    }
  }
  /** 分别保留首个字段和首个非空值集合，避免后续条件覆盖。 */
  private remember(taxonomy: string, { field, terms }: Partial<Pick<Clause, "field" | "terms">>) {
    const entry = (this.queried_terms[taxonomy] ??= {});
    if (field) entry.field ??= field;
    if (terms?.length) entry.terms ??= [...terms];
  }
}
