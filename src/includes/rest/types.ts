import type { PostResourceTarget, ResourceTarget, TaxonomyResourceTarget } from "./definitions.js";
/** WordPress REST 资源实体中使用的字段集合。 */
export interface WordPressResourceEntity {
  /** 实体 ID。 */
  id?: number;
  /** 内容资源标题对象。 */
  title?: { raw?: string; rendered?: string };
  /** 资源 slug。 */
  slug?: string;
  /** 内容资源状态。 */
  status?: string;
  /** 内容资源摘要对象。 */
  excerpt?: { raw?: string; rendered?: string };
  /** 内容资源正文对象。 */
  content?: { raw?: string; rendered?: string };
  /** 特色媒体附件 ID。 */
  featured_media?: number;
  /** 文章分类 ID。 */
  categories?: number[];
  /** 已通过 REST 暴露的 meta。 */
  meta?: Record<string, unknown>;
  /** taxonomy 名称。 */
  name?: string;
  /** taxonomy 描述。 */
  description?: string;
  /** taxonomy 父级 ID。 */
  parent?: number;
  /** 允许保留 WordPress 或插件返回的其他字段。 */
  [key: string]: unknown;
}

/** WordPress 原生文章集合可选的排序字段，层级文章类型可按菜单顺序排序。 */
export const POST_ORDER_FIELDS = [
  "author",
  "date",
  "id",
  "include",
  "modified",
  "parent",
  "relevance",
  "slug",
  "include_slugs",
  "title",
  "menu_order",
] as const;

/** 分类项集合允许的原生排序字段。 */
export const TERM_ORDER_FIELDS = [
  "id",
  "include",
  "name",
  "slug",
  "include_slugs",
  "term_group",
  "description",
  "count",
] as const;

/** 资源集合查询共享字段。 */
export interface ResourceQueryInput {
  /** 要查询的判别资源目标。 */
  target: ResourceTarget;
  /** 按单个或多个固定链接别名匹配。 */
  slug?: string | string[];
  /** 文章作者编号。 */
  author?: number | number[];
  /** 排除指定作者的文章。 */
  author_exclude?: number[];
  /** 排除指定父级的子页面。 */
  parent_exclude?: number[];
  /** 只查询与指定文章关联的分类项。 */
  post?: number;
  /** 文章修改时间下限。 */
  modified_after?: string;
  /** 文章修改时间上限。 */
  modified_before?: string;
  /** 以分类法原生标识筛选文章。 */
  taxonomies?: Record<string, number[]>;
  /** 按分类编号筛选文章。 */
  categories?: number[];
  /** 按标签编号筛选文章。 */
  tags?: number[];
  /** 排序方向。 */
  order?: "asc" | "desc";
  /** 用于 REST 排序的字段名。 */
  orderby?: (typeof POST_ORDER_FIELDS)[number] | (typeof TERM_ORDER_FIELDS)[number];
  /** 要排除的文章编号。 */
  exclude?: number[];
  /** 仅返回此时间之后发布的文章。 */
  after?: string;
  /** 仅返回此时间之前发布的文章。 */
  before?: string;
  /** 可选全文搜索文本。 */
  search?: string;
  /** 单个或多个资源状态。 */
  status?: string | string[];
  /** 可选资源 ID 白名单。 */
  include?: number[];
  /** 层级资源父级筛选；0 表示仅返回顶级术语。 */
  parent?: number;
  /** taxonomy 查询是否隐藏没有关联对象的空术语。 */
  hide_empty?: boolean;
}

/** 资源计数输入。 */
export interface ResourceCountInput extends ResourceQueryInput {
  /** 用于计算总页数的每页条目数。 */
  per_page?: number;
}

/** 资源列表输入。 */
export interface ResourceListInput extends ResourceQueryInput {
  /** REST 接口需要返回的字段，以逗号分隔。 */
  _fields?: string;
  /** 当前查询页码。 */
  page?: number;
  /** 当前查询每页条目数。 */
  per_page?: number;
}

/** 单个资源读取输入。 */
export interface ResourceGetInput {
  /** REST 接口需要返回的字段，以逗号分隔。 */
  _fields?: string;
  /** 要读取的判别资源目标。 */
  target: ResourceTarget;
  /** 要读取的正安全整数资源 ID。 */
  id: number;
  /** 读取上下文；edit 请求编辑权限并返回可编辑的原始内容，默认保持 WordPress view 行为。 */
  context?: "view" | "edit";
}

/** Post 类型资源创建和更新共享的写入字段。 */
export interface PostResourceBodyInput {
  /** 作者编号。 */
  post_author?: number | string;
  /** 评论开放状态。 */
  comment_status?: "open" | "closed";
  /** 通告开放状态。 */
  ping_status?: "open" | "closed";
  /** 文章密码，空字符串清除密码。 */
  post_password?: string;
  /** 站点当地发布时间。 */
  post_date?: string;
  /** 格林尼治标准发布时间。 */
  post_date_gmt?: string;
  /** 按注册的分类法标识指定关联编号。 */
  tax_input?: Record<string, number[]>;
  /** 标签编号，空数组清空关联。 */
  tags_input?: number[];
  /** 层级内容的父级编号，零表示顶级。 */
  post_parent?: number;
  /** 页面或支持该字段的自定义文章的排序值。 */
  menu_order?: number;
  /** 文章、页面或产品标题。 */
  post_title?: string;
  /** 资源 slug。 */
  post_name?: string;
  /** 文章、页面或产品状态。 */
  post_status?: string;
  /** 文章、页面或产品摘要。 */
  post_excerpt?: string;
  /** 直接传入的正文内容。 */
  post_content?: string;
  /** 特色媒体附件 ID，0 表示清空。 */
  featured_media?: number;
  /** 分类 ID 数组；映射字段由资源注册配置决定，空数组表示清空。 */
  post_category?: number[];
  /** 目标 REST 资源已经注册并允许写入的 meta 字段。 */
  meta_input?: Record<string, unknown>;
}

/** Taxonomy 类型资源创建和更新共享的写入字段。 */
export interface TaxonomyResourceBodyInput {
  /** taxonomy 资源名称。 */
  name?: string;
  /** 资源 slug。 */
  slug?: string;
  /** taxonomy 资源描述。 */
  description?: string;
  /** taxonomy 父级 ID，0 表示移除父级。 */
  parent?: number;
  /** 目标 REST taxonomy 已经注册并允许写入的 meta 字段。 */
  meta_input?: Record<string, unknown>;
}

/** 资源写入能够处理的两类数据联合。 */
export type ResourceBodyInput = PostResourceBodyInput | TaxonomyResourceBodyInput;

/** 单条资源创建输入。 */
export type ResourceCreateInput =
  | { /** 文章目标。 */ target: PostResourceTarget; /** 文章写入字段。 */ data: PostResourceBodyInput }
  | { /** 分类项目标。 */ target: TaxonomyResourceTarget; /** 分类项写入字段。 */ data: TaxonomyResourceBodyInput };

/** 单条资源更新输入。 */
export type ResourceUpdateInput = ResourceCreateInput & { /** 待更新记录编号。 */ id: number };

/** 单条资源删除输入。 */
export interface ResourceDeleteInput extends Pick<ResourceGetInput, "target" | "id"> {
  /** 仅文章类型可选择永久删除，分类项始终直接删除。 */
  force?: boolean;
}
