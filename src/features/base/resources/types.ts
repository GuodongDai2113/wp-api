import { type Pagination } from "../../support/response.js";
import { type PostResourceTarget, type ResourceTarget, type TaxonomyResourceTarget } from "./definitions.js";
import { type WordPressBatchError } from "../../support/wordpress.js";

/** 单个资源批量 JSON 文件允许占用的最大字节数。 */
export const MAX_RESOURCE_BATCH_JSON_BYTES = 25 * 1024 * 1024;

/** WordPress REST 资源实体中资源工具会读取的字段集合。 */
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

/** 计数和列表使用同一默认分页大小。 */
export const DEFAULT_PER_PAGE = 20;

/** 资源集合查询共享字段。 */
export interface ResourceQueryInput {
  /** 要查询的判别资源目标。 */
  target: ResourceTarget;
  /** 按单个或多个固定链接别名匹配。 */
  slug?: string | string[];
  /** 文章作者编号。 */
  author?: number | number[];
  /** 排除指定作者的文章。 */
  authorExclude?: number[];
  /** 排除指定父级的子页面。 */
  parentExclude?: number[];
  /** 只查询与指定文章关联的分类项。 */
  post?: number;
  /** 文章修改时间下限。 */
  modifiedAfter?: string;
  /** 文章修改时间上限。 */
  modifiedBefore?: string;
  /** 以分类法原生标识筛选文章。 */
  taxonomies?: Record<string, number[]>;
  /** 按分类编号筛选文章。 */
  categories?: number[];
  /** 按标签编号筛选文章。 */
  tags?: number[];
  /** 排序方向。 */
  order?: "asc" | "desc";
  /** 用于 REST 排序的字段名。 */
  orderBy?: (typeof POST_ORDER_FIELDS)[number] | (typeof TERM_ORDER_FIELDS)[number];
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
  hideEmpty?: boolean;
}

/** 资源计数工具输入。 */
export interface ResourceCountInput extends ResourceQueryInput {
  /** 用于计算总页数的每页条目数，默认 20。 */
  perPage?: number;
}

/** 资源列表工具输入。 */
export interface ResourceListInput extends ResourceQueryInput {
  /** 精确实体字段路径，下推到 REST _fields 并在本地兜底投影，不影响导出。 */
  fields?: string[];
  /** 当前内联结果页码。 */
  page?: number;
  /** 当前内联结果每页条目数。 */
  perPage?: number;
  /** 可选全量 JSON 对象数组输出路径，可直接用于批量更新或创建。 */
  outputFile?: string;
  /** 仅导出全部匹配记录，省略列表预览请求；必须同时提供 outputFile。 */
  exportOnly?: boolean;
  /** 是否在导出全部成功后原子替换已存在的输出文件。 */
  overwrite?: boolean;
}

/** 单个资源读取工具输入。 */
export interface ResourceGetInput {
  /** 精确实体字段路径，下推到 REST _fields 并在本地兜底投影，不影响导出。 */
  fields?: string[];
  /** 要读取的判别资源目标。 */
  target: ResourceTarget;
  /** 要读取的正安全整数资源 ID。 */
  id: number;
  /** 读取上下文；edit 请求编辑权限并返回可编辑的原始内容，默认保持 WordPress view 行为。 */
  context?: "view" | "edit";
}

/** 统一资源查询工具输入；operation 决定执行计数、列表或单条读取。 */
export interface ResourceQueryToolInput extends ResourceListInput {
  /** 查询操作：count 仅返回数量，list 返回分页列表，get 按 ID 返回单条资源。 */
  operation: "count" | "list" | "get";
  /** get 操作必填的资源 ID。 */
  id?: number;
  /** get 操作使用的读取上下文。 */
  context?: "view" | "edit";
}

/** Post 类型资源创建和更新共享的写入字段。 */
export interface PostResourceBodyInput {
  /** 站点当地发布时间。 */
  date?: string;
  /** 格林尼治标准发布时间。 */
  dateGmt?: string;
  /** 按注册的分类法标识指定关联编号。 */
  taxonomies?: Record<string, number[]>;
  /** 标签编号，空数组清空关联。 */
  tags?: number[];
  /** 层级内容的父级编号，零表示顶级。 */
  parent?: number;
  /** 页面或支持该字段的自定义文章的排序值。 */
  menuOrder?: number;
  /** 文章、页面或产品标题。 */
  title?: string;
  /** 资源 slug。 */
  slug?: string;
  /** 文章、页面或产品状态。 */
  status?: string;
  /** 文章、页面或产品摘要。 */
  excerpt?: string;
  /** 直接传入的正文内容，优先级高于 contentFile。 */
  content?: string;
  /** 保存正文内容的本地文件路径。 */
  contentFile?: string;
  /** 是否把解析后的 HTML 正文转换为 Gutenberg 区块标记。 */
  gutenberg?: boolean;
  /** 特色媒体附件 ID，0 表示清空。 */
  featuredMedia?: number;
  /** 分类 ID 数组；映射字段由资源注册配置决定，空数组表示清空。 */
  categories?: number[];
  /** 目标 REST 资源已经注册并允许写入的 meta 字段。 */
  meta?: Record<string, unknown>;
  /** 保存完整 WordPress REST meta 对象的本地 JSON 文件路径。 */
  metaFile?: string;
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
  meta?: Record<string, unknown>;
  /** 保存完整 WordPress REST meta 对象的本地 JSON 文件路径。 */
  metaFile?: string;
}

/** 资源写入工具能够处理的两类数据联合。 */
export type ResourceBodyInput = PostResourceBodyInput | TaxonomyResourceBodyInput;

/** 单条资源创建工具输入。 */
export type ResourceCreateInput =
  | { target: PostResourceTarget; data: PostResourceBodyInput }
  | { target: TaxonomyResourceTarget; data: TaxonomyResourceBodyInput };

/** 单条资源更新工具输入。 */
export type ResourceUpdateInput =
  | { target: PostResourceTarget; id: number; data: PostResourceBodyInput }
  | { target: TaxonomyResourceTarget; id: number; data: TaxonomyResourceBodyInput };

/** 单条资源删除工具输入。 */
export interface ResourceDeleteInput extends Pick<ResourceGetInput, "target" | "id"> {
  /** 仅文章类型可选择永久删除，分类项始终直接删除。 */
  force?: boolean;
}

/** 批量工具允许直接提供的 Post 字段，不支持逐项本地文件。 */
export type PostResourceBatchBodyInput = Omit<PostResourceBodyInput, "contentFile" | "metaFile">;

/** 批量工具允许直接提供的 taxonomy 字段，不支持逐项本地文件。 */
export type TaxonomyResourceBatchBodyInput = Omit<TaxonomyResourceBodyInput, "metaFile">;

/** 批量工具允许直接提供的两类资源数据。 */
export type ResourceBatchBodyInput = PostResourceBatchBodyInput | TaxonomyResourceBatchBodyInput;

/** 批量创建中的单条输入。 */
export interface ResourceBatchCreateItem<TData extends ResourceBatchBodyInput = ResourceBatchBodyInput> {
  /** 可选来源 ID，仅用于关联导出数据与新建结果，不发送给 WordPress。 */
  id?: number;
  /** 当前记录要写入的直接资源字段。 */
  data: TData;
}

/** 批量更新中的单条输入。 */
export interface ResourceBatchUpdateItem<TData extends ResourceBatchBodyInput = ResourceBatchBodyInput> {
  /** 要更新的资源 ID。 */
  id: number;
  /** 当前记录要写入的直接资源字段。 */
  data: TData;
}

/** 批量创建允许从文件导入或直接提供内联条目。 */
export type ResourceBatchCreateInput = {
  /** 批次内所有条目共用的资源目标。 */
  target: ResourceTarget;
} & ({ /** 批量导入文件。 */ jsonFile: string } | { /** 各自携带数据的创建条目。 */ items: ResourceBatchCreateItem[] });

/** 批量更新支持文件、逐项数据或多个目标共用一份数据。 */
export type ResourceBatchUpdateInput = {
  /** 批次内所有条目共用的资源目标。 */
  target: ResourceTarget;
} & (
  | { /** 批量导入文件。 */ jsonFile: string }
  | { /** 各自携带目标编号和数据的更新条目。 */ items: ResourceBatchUpdateItem[] }
  | {
      /** 共享更新数据的目标编号。 */
      ids: number[];
      /** 应用到每一个目标的字段。 */
      data: ResourceBatchBodyInput;
    }
);

/** 统一资源创建工具输入，支持单条和批量创建。 */
export type ResourceCreateToolInput = ResourceCreateInput | ResourceBatchCreateInput;

/** 统一资源更新工具输入，支持单条和批量更新。 */
export type ResourceUpdateToolInput = ResourceUpdateInput | ResourceBatchUpdateInput;

/** 统一资源删除工具输入；id 表示单条删除，ids 表示批量删除。 */
export interface ResourceDeleteToolInput {
  /** 要删除的判别资源目标。 */
  target: ResourceTarget;
  /** 单条删除使用的资源 ID；与 ids 互斥。 */
  id?: number;
  /** 批量删除目标编号，与 id 互斥。 */
  ids?: number[];
  /** 仅文章类型可选择永久删除，分类项始终直接删除。 */
  force?: boolean;
}

/** 资源计数工具返回结构。 */
export interface ResourceCountResult {
  /** 对应的判别资源目标。 */
  target: ResourceTarget;
  /** 匹配查询的资源总数。 */
  total: number;
  /** 按 perPage 计算的总页数。 */
  totalPages: number;
  /** 实际用于计算分页的每页条目数。 */
  perPage: number;
}

/** 资源 JSON 对象数组导出结果。 */
export interface ResourceExportResult {
  /** JSON 文件绝对路径。 */
  file_path: string;
  /** 实际导出的数据行数。 */
  rows: number;
  /** 实际成功读取并写入的分页数。 */
  totalPages: number;
  /** JSON 文件的 UTF-8 字节数。 */
  bytes: number;
  /** JSON 文件内容的 SHA-256。 */
  sha256: string;
}

/** 仅导出模式的返回结构；省略未查询的 items 和 pagination，不用空集合伪装预览。 */
export interface ResourceExportOnlyResult {
  /** 标记本次调用未查询内联预览。 */
  exportOnly: true;
  /** 实际写出的文件、行数与读取页数。 */
  export: ResourceExportResult;
}

/** 资源列表工具返回结构。 */
export interface ResourceListResult {
  /** 当前分页资源。 */
  items: WordPressResourceEntity[];
  /** WordPress 分页信息。 */
  pagination: Pagination;
  /** 提供 outputFile 时生成的全量 JSON 信息。 */
  export?: ResourceExportResult;
}

/** 资源批量操作单项结果。 */
export interface ResourceBatchItemResult {
  /** 从零开始的输入顺序索引。 */
  index: number;
  /** 批量创建时可选的原始来源 ID。 */
  sourceId?: number;
  /** 创建后或更新目标的 WordPress ID。 */
  id?: number;
  /** 当前记录是否成功。 */
  success: boolean | null;
  /** 仅用于未知或尚未执行的条目；success=null，不能视为已失败。 */
  state?: "unknown" | "not_executed";
  /** 失败后的规范化错误。 */
  error?: WordPressBatchError;
}

/** 资源批量操作汇总结果。 */
export interface ResourceBatchResult {
  /** 本次操作使用的判别资源目标。 */
  target: ResourceTarget;
  /** 输入记录总数。 */
  total: number;
  /** 成功记录数。 */
  succeeded: number;
  /** 失败记录数。 */
  failed: number;
  /** 已发出但无法确认结果的条目数；必须先核对站点，不得直接重跑创建。 */
  unknown: number;
  /** 中断后尚未发送的条目数。 */
  notExecuted: number;
  /** 结果未知时的核查提示，避免盲目重跑已确认创建的条目。 */
  recovery?: string;
  /** 与输入顺序一致的逐项结果。 */
  items: ResourceBatchItemResult[];
}
