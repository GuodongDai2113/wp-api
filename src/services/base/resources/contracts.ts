import type { ResourceTarget } from "./definitions.js";
/** 使用 SDK 实体并保留原始特色媒体编号。 */
export type WordPressResourceEntity = import("@jellydai/wp-ts-sdk/includes").ResourceEntity & {
  /** 特色媒体附件编号。 */ featured_media?: number;
};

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

/** 单条资源删除输入。 */
export interface ResourceDeleteInput extends Pick<ResourceGetInput, "target" | "id"> {
  /** 仅文章类型可选择永久删除，分类项始终直接删除。 */
  force?: boolean;
}
