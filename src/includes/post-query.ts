import { WP_Tax_Query, type WP_Tax_Query_Args } from "./tax-query.js";
/** 文章查询接受的排序方向。 */
type Direction = "asc" | "desc" | "ASC" | "DESC";
/** 按评论数量筛选文章的比较条件。 */
interface CommentCount {
  /** 目标评论条数。 */
  value: number;
  /** 评论数量比较运算符。 */
  compare?: "=" | "!=" | ">" | ">=" | "<" | "<=";
}
/** 对应 WordPress 7.2 class-wp-query.php 原生文章查询参数。 */
export interface WP_Query_Args {
  /** 附件编号。 */
  attachment_id?: number;
  /** 作者编号或逗号分隔的编号列表。 */
  author?: number | string;
  /** 作者别名。 */
  author_name?: string;
  /** 包含的作者编号。 */
  author__in?: number[];
  /** 排除的作者编号。 */
  author__not_in?: number[];
  /** 是否缓存查询结果。 */
  cache_results?: boolean;
  /** 分类目录编号或编号列表（含后代）。 */
  cat?: number | string;
  /** 必须全部匹配的分类目录编号。 */
  category__and?: number[];
  /** 至少匹配一个的分类目录编号。 */
  category__in?: number[];
  /** 排除的分类目录编号。 */
  category__not_in?: number[];
  /** 分类目录别名。 */
  category_name?: string;
  /** 评论数量或比较条件。 */
  comment_count?: number | CommentCount;
  /** 评论开放状态。 */
  comment_status?: string;
  /** 每页评论数量。 */
  comments_per_page?: number;
  /** 复合日期条件。 */
  date_query?: Record<string, unknown> | readonly Record<string, unknown>[];
  /** 月内日期。 */
  day?: number;
  /** 是否精确匹配关键词。 */
  exact?: boolean;
  /** 返回完整文章、编号或父级映射。 */
  fields?: "" | "all" | "ids" | "id=>parent";
  /** 小时数。 */
  hour?: number;
  /** 是否忽略置顶顺序。 */
  ignore_sticky_posts?: boolean | 0 | 1;
  /** 连续数字表示的年月时间。 */
  m?: number | string;
  /** 元数据键。 */
  meta_key?: string | string[];
  /** 元数据值。 */
  meta_value?: number | string | string[];
  /** 元数据值的比较符。 */
  meta_compare?: string;
  /** 元数据键的比较符。 */
  meta_compare_key?: string;
  /** 元数据值的转换类型。 */
  meta_type?: string;
  /** 元数据键的转换类型。 */
  meta_type_key?: string;
  /** 复合元数据条件。 */
  meta_query?: Record<string, unknown> | readonly Record<string, unknown>[];
  /** 菜单顺序。 */
  menu_order?: number;
  /** 分钟数。 */
  minute?: number;
  /** 月份。 */
  monthnum?: number;
  /** 文章别名。 */
  name?: string;
  /** 是否取消分页。 */
  nopaging?: boolean;
  /** 是否跳过总数统计。 */
  no_found_rows?: boolean;
  /** 跳过的文章数量。 */
  offset?: number;
  /** 默认排序方向。 */
  order?: Direction;
  /** 排序表达式或逐字段方向映射。 */
  orderby?: string | Record<string, Direction>;
  /** 文章编号。 */
  p?: number;
  /** 单篇内容的分页编号。 */
  page?: number;
  /** 列表页码。 */
  paged?: number;
  /** 页面编号。 */
  page_id?: number;
  /** 页面路径。 */
  pagename?: string;
  /** 用户权限限制。 */
  perm?: "readable" | "editable";
  /** 通告开放状态。 */
  ping_status?: string;
  /** 限定文章编号。 */
  post__in?: number[];
  /** 排除文章编号。 */
  post__not_in?: number[];
  /** 附件媒体类型。 */
  post_mime_type?: string | string[];
  /** 限定文章别名。 */
  post_name__in?: string[];
  /** 父级编号，零表示顶级。 */
  post_parent?: number;
  /** 允许的父级编号。 */
  post_parent__in?: number[];
  /** 排除的父级编号。 */
  post_parent__not_in?: number[];
  /** 文章类型。 */
  post_type?: string | string[];
  /** 发布状态。 */
  post_status?: string | string[];
  /** 每页文章数量，负一表示全部。 */
  posts_per_page?: number;
  /** 归档每页文章数量。 */
  posts_per_archive_page?: number;
  /** 搜索关键词。 */
  s?: string;
  /** 参与关键词检索的列。 */
  search_columns?: ("post_title" | "post_excerpt" | "post_content")[];
  /** 秒数。 */
  second?: number;
  /** 是否按完整短语搜索。 */
  sentence?: boolean;
  /** 是否跳过过滤钩子。 */
  suppress_filters?: boolean;
  /** 标签别名表达式。 */
  tag?: string;
  /** 必须全部匹配的标签编号。 */
  tag__and?: number[];
  /** 至少匹配一个的标签编号。 */
  tag__in?: number[];
  /** 排除的标签编号。 */
  tag__not_in?: number[];
  /** 标签编号或编号列表。 */
  tag_id?: number | string;
  /** 必须全部匹配的标签别名。 */
  tag_slug__and?: string[];
  /** 至少匹配一个的标签别名。 */
  tag_slug__in?: string[];
  /** 复合分类条件。 */
  tax_query?: WP_Tax_Query_Args;
  /** 精确匹配文章标题。 */
  title?: string;
  /** 是否预加载文章元数据。 */
  update_post_meta_cache?: boolean;
  /** 是否预加载文章分类关系。 */
  update_post_term_cache?: boolean;
  /** 是否预加载菜单项关联。 */
  update_menu_item_cache?: boolean;
  /** 是否延迟加载分类项元数据。 */
  lazy_load_term_meta?: boolean;
  /** 年内周次。 */
  w?: number;
  /** 四位年份。 */
  year?: number;
  /** 附件别名。 */
  attachment?: string;
  /** 按密码保护状态过滤。 */
  has_password?: boolean;
  /** 精确匹配文章密码。 */
  post_password?: string;
}
/** 解析可离线确定的文章查询条件，站点选项和权限由服务端决定。 */
export class WP_Query {
  /** 调用方传入的原始查询条件。 */
  readonly query: WP_Query_Args;
  /** 应用分页与缓存规则后的参数。 */
  readonly query_vars: WP_Query_Args;
  /** 显式分类条件对应的查询树。 */
  readonly tax_query: WP_Tax_Query;

  /** 按核心规则处理分页、搜索范围与元数据缓存的联动。 */
  constructor(args: WP_Query_Args = {}) {
    this.query = structuredClone(args);
    const vars = structuredClone(args);
    vars.fields ??= "";
    vars.ignore_sticky_posts ??= false;
    vars.suppress_filters ??= false;
    vars.cache_results ??= true;
    vars.update_post_meta_cache ??= true;
    vars.update_post_term_cache ??= true;
    vars.update_menu_item_cache ??= false;
    vars.lazy_load_term_meta ??= vars.update_post_term_cache;
    if (vars.lazy_load_term_meta) vars.update_post_term_cache = true;
    vars.no_found_rows ??= false;
    if (vars.s !== undefined) vars.post_type ??= "any";
    if (vars.posts_per_page === 0) delete vars.posts_per_page;
    if (vars.posts_per_page !== undefined && vars.posts_per_page < -1)
      vars.posts_per_page = Math.abs(vars.posts_per_page);
    vars.nopaging ??= vars.posts_per_page === -1;
    this.query_vars = vars;
    this.tax_query = new WP_Tax_Query(vars.tax_query);
  }
}
