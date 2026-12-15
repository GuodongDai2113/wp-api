import { WP_Post_Type, type WP_Post_Type_Args } from "./post-type.js";
import { WP_Taxonomy, type WP_Taxonomy_Args } from "./taxonomy.js";

/** 建立独立的核心注册表，供不同扩展或站点隔离同名定义。 */
export function createWordPressRegistry() {
  /** 保存当前注册表内的文章类型对象。 */
  const posts = new Map<string, WP_Post_Type>();
  /** 保存当前注册表内的分类法对象，关联关系以 object_type 为准。 */
  const taxonomies = new Map<string, WP_Taxonomy>();

  /** 按核心文章类型标识规则规范名称，禁止覆盖当前注册表内的定义。 */
  function register_post_type(post_type: string, args: WP_Post_Type_Args = {}): WP_Post_Type {
    const name = post_type.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!name || name === "0" || name.length > 20) throw new TypeError("Invalid post type: " + post_type);
    if (posts.has(name)) throw new Error("Post type already registered: " + name);
    const type = new WP_Post_Type(name, structuredClone(args));
    posts.set(name, type);
    for (const taxonomy of type.taxonomies) register_taxonomy_for_object_type(taxonomy, name);
    return type;
  }

  /** 按核心长度限制注册分类法，并合并此前由文章类型声明的关联。 */
  function register_taxonomy(
    taxonomy: string,
    object_type: string | string[],
    args: WP_Taxonomy_Args = {},
  ): WP_Taxonomy {
    if (!/^[a-z0-9_-]{1,32}$/.test(taxonomy) || taxonomy === "0") throw new TypeError("Invalid taxonomy: " + taxonomy);
    if (taxonomies.has(taxonomy)) throw new Error("Taxonomy already registered: " + taxonomy);
    const type = new WP_Taxonomy(taxonomy, object_type, structuredClone(args));
    taxonomies.set(taxonomy, type);
    for (const post of posts.values())
      if (post.taxonomies.includes(taxonomy)) register_taxonomy_for_object_type(taxonomy, post.name);
    return type;
  }

  /** 将已注册的分类法关联到文章类型，重复关联不会产生重复项。 */
  function register_taxonomy_for_object_type(taxonomy: string, object_type: string): boolean {
    const type = taxonomies.get(taxonomy);
    if (!type || !posts.has(object_type)) return false;
    if (!type.object_type.includes(object_type)) type.object_type.push(object_type);
    return true;
  }

  /** 获取文章类型对象，缺少定义时与核心一致返回空值。 */
  function get_post_type_object(name: string): WP_Post_Type | null {
    return posts.get(name) ?? null;
  }
  /** 获取分类法对象，缺少定义时与核心一致返回假值。 */
  function get_taxonomy(name: string): WP_Taxonomy | false {
    return taxonomies.get(name) ?? false;
  }
  /** 判断文章类型是否已经注册。 */
  function post_type_exists(name: string): boolean {
    return posts.has(name);
  }
  /** 判断分类法是否已经注册。 */
  function taxonomy_exists(name: string): boolean {
    return taxonomies.has(name);
  }
  /** 按注册顺序列出所有文章类型标识。 */
  function get_post_types(): string[] {
    return [...posts.keys()];
  }
  /** 按注册顺序列出所有分类法标识。 */
  function get_taxonomies(): string[] {
    return [...taxonomies.keys()];
  }
  /** 返回关联指定对象类型的分类法标识。 */
  function get_object_taxonomies(object_type: string): string[] {
    return [...taxonomies.values()].filter((t) => t.object_type.includes(object_type)).map((t) => t.name);
  }
  /** 判断编辑功能是否可用，处理核心默认功能和编辑器隐含的自动保存支持。 */
  function post_type_supports(name: string, feature: string): boolean {
    const supports = posts.get(name)?.supports;
    if (!supports) return false;
    if (!Object.keys(supports).length) return ["title", "editor", "autosave"].includes(feature);
    const enabled = Array.isArray(supports)
      ? supports.includes(feature)
      : Object.hasOwn(supports, feature) && supports[feature] !== false;
    return enabled || (feature === "autosave" && post_type_supports(name, "editor"));
  }

  // 内置类型用于解析关联，媒体与经典菜单仍由专用服务处理。
  register_post_type("post", {
    _builtin: true,
    public: true,
    query_var: false,
    rewrite: false,
    show_in_rest: true,
    show_in_abilities: true,
    rest_base: "posts",
    supports: [
      "title",
      "editor",
      "author",
      "thumbnail",
      "excerpt",
      "trackbacks",
      "custom-fields",
      "comments",
      "revisions",
      "post-formats",
    ],
  });
  register_post_type("page", {
    _builtin: true,
    public: true,
    publicly_queryable: false,
    capability_type: "page",
    query_var: false,
    rewrite: false,
    hierarchical: true,
    show_in_rest: true,
    show_in_abilities: true,
    rest_base: "pages",
    supports: ["title", "editor", "author", "thumbnail", "page-attributes", "custom-fields", "comments", "revisions"],
  });
  register_post_type("attachment", {
    _builtin: true,
    public: true,
    show_in_rest: true,
    rest_base: "media",
    supports: ["title", "author", "comments"],
  });
  register_post_type("nav_menu_item", {
    _builtin: true,
    query_var: false,
    rewrite: false,
    show_in_rest: true,
    rest_base: "menu-items",
  });
  register_taxonomy("category", "post", {
    _builtin: true,
    hierarchical: true,
    show_in_rest: true,
    rest_base: "categories",
  });
  register_taxonomy("post_tag", "post", { _builtin: true, show_in_rest: true, rest_base: "tags" });
  register_taxonomy("nav_menu", "nav_menu_item", {
    _builtin: true,
    public: false,
    show_in_rest: true,
    rest_base: "menus",
  });

  return {
    register_post_type,
    register_taxonomy,
    register_taxonomy_for_object_type,
    get_post_type_object,
    get_taxonomy,
    post_type_exists,
    taxonomy_exists,
    get_post_types,
    get_taxonomies,
    get_object_taxonomies,
    post_type_supports,
  };
}

/** 描述可传入资源适配层的独立注册表。 */
export type WordPressRegistry = ReturnType<typeof createWordPressRegistry>;
/** 默认注册表供单一上下文直接使用，多个扩展应分别创建独立注册表。 */
export const defaultRegistry = createWordPressRegistry();
/** 提供与 WordPress 同名的默认注册和查询函数。 */
export const {
  register_post_type,
  register_taxonomy,
  register_taxonomy_for_object_type,
  get_post_type_object,
  get_taxonomy,
  post_type_exists,
  taxonomy_exists,
  get_post_types,
  get_taxonomies,
  get_object_taxonomies,
  post_type_supports,
} = defaultRegistry;
