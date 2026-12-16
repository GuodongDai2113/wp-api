import { type Pagination } from "../../../includes/rest/response.js";
import { type PostResourceTarget, type TaxonomyResourceTarget, type ResourceTarget } from "./definitions.js";
import { type WordPressBatchError } from "../../../includes/rest/batch.js";

import type {
  ResourceListInput as PageInput,
  ResourceGetInput as GetInput,
  PostResourceBodyInput as NativePost,
  TaxonomyResourceBodyInput as NativeTerm,
  WordPressResourceEntity,
} from "../../../includes/rest/types.js";
export * from "../../../includes/rest/types.js";
/** 单个资源批量 JSON 文件允许占用的最大字节数。 */
export const MAX_RESOURCE_BATCH_JSON_BYTES = 25 * 1024 * 1024;

/** 工具列表和计数共享的默认分页大小。 */
export const DEFAULT_PER_PAGE = 20;
/** 详情查询允许选择精确字段路径。 */
export interface ResourceGetInput extends Omit<GetInput, "_fields"> {
  /** 需要返回的字段路径。 */
  fields?: string[];
}

/** 业务列表支持同时导出完整集合。 */
export interface ResourceListInput extends Omit<PageInput, "_fields"> {
  /** 预览返回的精确字段路径。 */ fields?: string[];
  /** 可选全量 JSON 对象数组输出路径，可直接用于批量更新或创建。 */
  outputFile?: string;
  /** 仅导出全部匹配记录，省略列表预览请求；必须同时提供 outputFile。 */
  exportOnly?: boolean;
  /** 是否在导出全部成功后原子替换已存在的输出文件。 */
  overwrite?: boolean;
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

/** 工具协议字段与原生文章属性的对应关系。 */
export const postKeys = {
  /** 文章、页面或产品标题。 */
  title: "post_title",
  /** 直接传入的正文内容。 */
  content: "post_content",
  /** 文章、页面或产品摘要。 */
  excerpt: "post_excerpt",
  /** 文章、页面或产品状态。 */
  status: "post_status",
  /** 资源 slug。 */
  slug: "post_name",
  /** 层级内容的父级编号，零表示顶级。 */
  parent: "post_parent",
  /** 页面或支持该字段的自定义文章的排序值。 */
  menuOrder: "menu_order",
  /** 站点当地发布时间。 */
  date: "post_date",
  /** 格林尼治标准发布时间。 */
  dateGmt: "post_date_gmt",
  /** 作者编号。 */
  author: "post_author",
  /** 评论开放状态。 */
  commentStatus: "comment_status",
  /** 通告开放状态。 */
  pingStatus: "ping_status",
  /** 文章密码，空字符串清除密码。 */
  password: "post_password",
  /** 分类 ID 数组；映射字段由资源注册配置决定，空数组表示清空。 */
  categories: "post_category",
  /** 标签编号，空数组清空关联。 */
  tags: "tags_input",
  /** 按注册的分类法标识指定关联编号。 */
  taxonomies: "tax_input",
  /** 目标 REST 资源已经注册并允许写入的 meta 字段。 */
  meta: "meta_input",
  /** 特色媒体附件 ID，0 表示清空。 */
  featuredMedia: "featured_media",
} as const satisfies Record<string, keyof NativePost>;

/** 分类项工具字段与原生属性的对应关系。 */
export const termKeys = {
  /** 分类项名称。 */
  name: "name",
  /** 固定链接别名。 */
  slug: "slug",
  /** 分类项描述。 */
  description: "description",
  /** 父级编号。 */
  parent: "parent",
  /** 分类项元数据。 */
  meta: "meta_input",
} as const satisfies Record<string, keyof NativeTerm>;

/** 从原生写入字段推导工具参数类型，工具端只接受数字作者编号。 */
type PostFields = {
  /** 映射后的工具字段值。 */
  [Key in keyof typeof postKeys]?: Key extends "author" ? number : NativePost[(typeof postKeys)[Key]];
};
/** 分类项工具字段的取值类型由原生定义提供。 */
type TermFields = {
  /** 映射后的分类项工具字段值。 */
  [Key in keyof typeof termKeys]?: NativeTerm[(typeof termKeys)[Key]];
};

/** 文章业务支持从本地文件读取正文和元数据。 */
export interface PostResourceBodyInput extends PostFields {
  /** 正文文件路径，内联正文优先。 */
  contentFile?: string;
  /** 是否在提交前转换为区块标记。 */
  gutenberg?: boolean;
  /** 本地元数据文件路径。 */
  metaFile?: string;
}
/** 分类项业务允许单独提供元数据文件。 */
export interface TaxonomyResourceBodyInput extends TermFields {
  /** 本地元数据文件路径。 */
  metaFile?: string;
}
/** 资源写入工具能够处理的两类数据联合。 */
export type ResourceBodyInput = PostResourceBodyInput | TaxonomyResourceBodyInput;

/** 单条资源创建工具输入。 */
export type ResourceCreateInput =
  | { /** 文章目标。 */ target: PostResourceTarget; /** 工具输入的文章数据。 */ data: PostResourceBodyInput }
  | {
      /** 分类项目标。 */ target: TaxonomyResourceTarget;
      /** 工具输入的分类项数据。 */ data: TaxonomyResourceBodyInput;
    };

/** 业务更新可选择文件或内联数据。 */
export type ResourceUpdateInput = ResourceCreateInput & { /** 需要更新的资源编号。 */ id: number };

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

/** 资源计数返回结构。 */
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
