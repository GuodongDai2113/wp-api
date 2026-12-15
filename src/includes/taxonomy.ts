import { WP_Object_Type, type WP_Object_Type_Args } from "./object-type.js";
import type { WP_Term } from "./term.js";
import type { WP_Term_Query_Args } from "./term-query.js";
/** 注册默认分类项所用的三个核心字段。 */
type DefaultTerm = Pick<WP_Term, "name" | "slug" | "description">;
/** 分类法专属注册参数，保留核心允许的简写形式。 */
export type WP_Taxonomy_Args = WP_Object_Type_Args &
  Partial<Omit<WP_Taxonomy, keyof WP_Object_Type | "object_type" | "default_term">> & {
    /** 指定默认分类项名称或完整配置。 */
    default_term?: string | Partial<DefaultTerm> | null;
  };
/** 对应 WordPress 7.2 class-wp-taxonomy.php 的分类法定义。 */
export class WP_Taxonomy extends WP_Object_Type {
  /** 关联的对象类型。 */
  object_type: string[];
  /** 是否出现在后台菜单。 */
  show_in_menu: boolean;
  /** 是否显示标签云。 */
  show_tagcloud: boolean;
  /** 是否允许快速编辑。 */
  show_in_quick_edit: boolean;
  /** 是否在文章列表显示分类列。 */
  show_admin_column: boolean;
  /** 编辑框回调名称或关闭标记。 */
  meta_box_cb: string | false;
  /** 编辑框内容清理回调名称。 */
  meta_box_sanitize_cb: string;
  /** 更新关联计数的回调名称。 */
  update_count_callback: string;
  /** 默认分类项的名称、别名和描述。 */
  default_term: DefaultTerm | null;
  /** 是否按分配顺序保存分类项。 */
  sort: boolean | null;
  /** 查询关联分类项的附加参数。 */
  args: WP_Term_Query_Args | null;
  /** 按核心 set_props 的顺序解析分类法可见性、权限及默认配置。 */
  constructor(name: string, object_type: string | string[], args: WP_Taxonomy_Args = {}) {
    super(name, args, true);
    if (!this.publicly_queryable) this.query_var = false;
    this.cap = {
      manage_terms: "manage_categories",
      edit_terms: "manage_categories",
      delete_terms: "manage_categories",
      assign_terms: "edit_posts",
      ...this.cap,
    };
    this.object_type = [...new Set(typeof object_type === "string" ? [object_type] : object_type)];
    this.show_in_menu = this.show_ui && (args.show_in_menu ?? true);
    this.show_tagcloud = args.show_tagcloud ?? this.show_ui;
    this.show_in_quick_edit = args.show_in_quick_edit ?? this.show_ui;
    this.show_admin_column = args.show_admin_column ?? false;
    this.meta_box_cb = args.meta_box_cb ?? (this.hierarchical ? "post_categories_meta_box" : "post_tags_meta_box");
    this.meta_box_sanitize_cb =
      args.meta_box_sanitize_cb ??
      (this.meta_box_cb === "post_categories_meta_box"
        ? "taxonomy_meta_box_sanitize_cb_checkboxes"
        : "taxonomy_meta_box_sanitize_cb_input");
    this.update_count_callback = args.update_count_callback ?? "";
    this.default_term = !args.default_term
      ? null
      : {
          name: "",
          slug: "",
          description: "",
          ...(typeof args.default_term === "string" ? { name: args.default_term } : args.default_term),
        };
    this.sort = args.sort ?? null;
    this.args = args.args ?? null;
  }
}
