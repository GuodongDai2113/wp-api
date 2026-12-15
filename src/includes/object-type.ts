/** 文章类型和分类法在核心 set_props 中共用的注册参数。 */
export interface WP_Object_Type_Args {
  /** 资源显示名称。 */
  label?: string;
  /** 各界面使用的本地化文案。 */
  labels?: Record<string, string | null>;
  /** 资源用途说明。 */
  description?: string;
  /** 是否向公众开放。 */
  public?: boolean;
  /** 是否允许父子层级。 */
  hierarchical?: boolean;
  /** 是否允许前台查询。 */
  publicly_queryable?: boolean;
  /** 是否启用后台管理界面。 */
  show_ui?: boolean;
  /** 是否可在导航菜单中选择。 */
  show_in_nav_menus?: boolean;
  /** 自定义权限名称映射。 */
  capabilities?: Record<string, string>;
  /** 固定链接重写开关或详细规则。 */
  rewrite?: boolean | Record<string, unknown>;
  /** 前台查询变量，真值表示采用注册名。 */
  query_var?: boolean | string;
  /** 是否通过REST接口公开。 */
  show_in_rest?: boolean;
  /** 自定义资源路由段。 */
  rest_base?: string | false;
  /** 自定义接口命名空间。 */
  rest_namespace?: string | false;
  /** 服务端控制器类名。 */
  rest_controller_class?: string | false;
  /** 是否为核心内置类型。 */
  _builtin?: boolean;
}

/** 共享 WP_Post_Type 和 WP_Taxonomy 的注册字段及前台环境下的默认值规则。 */
export abstract class WP_Object_Type {
  /** 注册标识。 */
  name: string;
  /** 显示名称。 */
  label: string;
  /** 本地化文案。 */
  labels: Record<string, string | null>;
  /** 类型说明。 */
  description: string;
  /** 是否公开。 */
  public: boolean;
  /** 是否支持层级。 */
  hierarchical: boolean;
  /** 是否可在前台查询。 */
  publicly_queryable: boolean;
  /** 是否提供管理界面。 */
  show_ui: boolean;
  /** 是否可添加至导航菜单。 */
  show_in_nav_menus: boolean;
  /** 权限名称映射。 */
  cap: Record<string, string>;
  /** 固定链接重写配置。 */
  rewrite: boolean | Record<string, unknown>;
  /** 前台查询变量或关闭标记。 */
  query_var: string | false;
  /** 是否启用REST接口。 */
  show_in_rest: boolean;
  /** 资源路由段，未覆盖时为假。 */
  rest_base: string | false;
  /** 接口命名空间。 */
  rest_namespace: string | false;
  /** 接口控制器类名。 */
  rest_controller_class: string | false;
  /** 是否为内置类型。 */
  _builtin: boolean;
  /** 按具体类型的公开默认值初始化共用属性，保留显式关闭的选项。 */
  protected constructor(name: string, args: WP_Object_Type_Args, defaultPublic: boolean) {
    this.name = name;
    this.label = args.labels?.name ?? args.label ?? name;
    this.labels = { ...args.labels, name: this.label };
    this.description = args.description ?? "";
    this.public = args.public ?? defaultPublic;
    this.hierarchical = args.hierarchical ?? false;
    this.publicly_queryable = args.publicly_queryable ?? this.public;
    this.show_ui = args.show_ui ?? this.public;
    this.show_in_nav_menus = args.show_in_nav_menus ?? this.public;
    this.cap = { ...args.capabilities };
    this.rewrite = args.rewrite ?? true;
    this.query_var = args.query_var === true ? name : (args.query_var ?? name);
    this.show_in_rest = args.show_in_rest ?? false;
    this.rest_base = args.rest_base ?? false;
    this.rest_namespace = args.rest_namespace || (this.show_in_rest ? "wp/v2" : false);
    this.rest_controller_class = args.rest_controller_class ?? false;
    this._builtin = args._builtin ?? false;
  }
}
