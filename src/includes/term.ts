/** 对应 WordPress 7.2 的 class-wp-term.php，保存核心对象的原生字段。 */
export class WP_Term {
  /** 分类项编号。 */
  term_id: number;
  /** 分类项名称。 */
  name: string;
  /** 固定链接别名。 */
  slug: string;
  /** 别名分组编号。 */
  term_group: number | "";
  /** 分类项与分类法的关联编号。 */
  term_taxonomy_id: number;
  /** 分类法标识。 */
  taxonomy: string;
  /** 分类项描述。 */
  description: string;
  /** 父级分类项编号。 */
  parent: number;
  /** 关联对象数量。 */
  count: number;
  /** 数据过滤上下文。 */
  filter: string;

  /** 用核心数据构造对象，缺失字段采用 PHP 类声明的初始值。 */
  constructor(data: Pick<WP_Term, "term_id"> & Partial<Omit<WP_Term, "to_array">>) {
    this.term_id = data.term_id;
    this.name = data.name ?? "";
    this.slug = data.slug ?? "";
    this.term_group = data.term_group ?? "";
    this.term_taxonomy_id = data.term_taxonomy_id ?? 0;
    this.taxonomy = data.taxonomy ?? "";
    this.description = data.description ?? "";
    this.parent = data.parent ?? 0;
    this.count = data.count ?? 0;
    this.filter = data.filter ?? "raw";
  }
  /** 导出不含类方法的独立字段副本。 */
  to_array(): Omit<WP_Term, "to_array"> {
    return { ...this };
  }
}
