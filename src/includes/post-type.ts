import { WP_Object_Type, type WP_Object_Type_Args } from "./object-type.js";

/** 文章类型专属注册参数，保留核心允许的简写形式。 */
export type WP_Post_Type_Args = WP_Object_Type_Args &
  Partial<Omit<WP_Post_Type, keyof WP_Object_Type | "capability_type">> & {
    /** 权限词根或单复数词根对。 */
    capability_type?: string | [string, string];
  };
/** 对应 WordPress 7.2 class-wp-post-type.php 的文章类型定义。 */
export class WP_Post_Type extends WP_Object_Type {
  /** 是否从前台搜索中排除。 */
  exclude_from_search: boolean;
  /** 是否允许嵌入文章。 */
  embeddable: boolean;
  /** 归档开关或归档别名。 */
  has_archive: boolean | string;
  /** 是否支持随机访问归档文章。 */
  randomable: boolean;
  /** 后台菜单开关或父菜单标识。 */
  show_in_menu: boolean | string;
  /** 是否显示在管理工具栏。 */
  show_in_admin_bar: boolean;
  /** 菜单位置。 */
  menu_position: number | null;
  /** 菜单图标。 */
  menu_icon: string | null;
  /** 权限名称单数词根。 */
  capability_type: string;
  /** 是否映射对象级权限。 */
  map_meta_cap: boolean;
  /** 编辑器功能及附加选项。 */
  supports: false | string[] | Record<string, unknown>;
  /** 服务端注册编辑框的回调名称。 */
  register_meta_box_cb: string | null;
  /** 注册时声明的分类法标识。 */
  taxonomies: string[];
  /** 是否允许导出。 */
  can_export: boolean;
  /** 删除作者时是否删除文章。 */
  delete_with_user: boolean | null;
  /** 新建文章使用的区块模板。 */
  template: unknown[][];
  /** 区块模板锁定方式。 */
  template_lock: false | "all" | "insert" | "contentOnly";
  /** 后台编辑链接模板。 */
  _edit_link: string;
  /** 是否向能力接口公开。 */
  show_in_abilities: boolean;
  /** 修订版本控制器类名。 */
  revisions_rest_controller_class: string | false;
  /** 自动保存控制器类名。 */
  autosave_rest_controller_class: string | false;
  /** 是否在修订和自动保存路由后注册。 */
  late_route_registration: boolean;
  /** 按核心 set_props 的顺序解析文章类型可见性、权限及默认配置。 */
  constructor(name: string, args: WP_Post_Type_Args = {}) {
    super(name, args, false);

    this.exclude_from_search = args.exclude_from_search ?? !this.public;
    this.embeddable = args.embeddable ?? this.public;
    this.has_archive = args.has_archive ?? false;
    this.randomable = args.randomable ?? (this.publicly_queryable && !!this.has_archive);
    this.show_in_menu = this.show_ui && (args.show_in_menu ?? true);
    this.show_in_admin_bar = args.show_in_admin_bar ?? !!this.show_in_menu;
    this.menu_position = args.menu_position ?? null;
    this.menu_icon = args.menu_icon ?? null;
    this.capability_type = Array.isArray(args.capability_type)
      ? args.capability_type[0]
      : (args.capability_type ?? "post");
    this.map_meta_cap =
      args.map_meta_cap ??
      (!Object.keys(this.cap).length &&
        !Array.isArray(args.capability_type) &&
        ["post", "page"].includes(this.capability_type));
    this.supports = args.supports ?? [];
    this.register_meta_box_cb = args.register_meta_box_cb ?? null;
    this.taxonomies = [...new Set(args.taxonomies)];
    this.can_export = args.can_export ?? true;
    this.delete_with_user = args.delete_with_user ?? null;
    this.template = args.template ?? [];
    this.template_lock = args.template_lock ?? false;
    this._edit_link = args._edit_link ?? (this.show_ui ? "post.php?post=%d" : "");
    this.show_in_abilities = args.show_in_abilities ?? false;
    this.revisions_rest_controller_class = args.revisions_rest_controller_class ?? false;
    this.autosave_rest_controller_class = args.autosave_rest_controller_class ?? false;
    this.late_route_registration = args.late_route_registration ?? false;
  }
}
