import { defaultRegistry, type WordPressRegistry, type WP_Object_Type } from "../../../includes/index.js";
import { registerResources, type ResourceConfig } from "./definitions.js";

/** 通用资源请求固定发往 wp/v2，防止自定义命名空间意外落入同名核心路由。 */
function resourceRoute(type: WP_Object_Type): string {
  if (type.rest_namespace !== "wp/v2") throw new TypeError("Unsupported resource namespace: " + type.rest_namespace);
  return type.rest_base || type.name;
}

/** 在扩展装配时一次性提交已公开的自定义类型，保持原有 CRUD 校验和扩展作用域。 */
export function registerWordPressResources(registry: WordPressRegistry = defaultRegistry): void {
  const definitions: Record<string, ResourceConfig> = Object.create(null);
  for (const name of registry.get_taxonomies()) {
    const taxonomy = registry.get_taxonomy(name);
    if (!taxonomy || taxonomy._builtin || !taxonomy.show_in_rest) continue;
    definitions["taxonomy_" + name] = {
      /** 分类项沿用永久删除策略。 */
      type: "taxonomy",
      /** 保留工具使用的原生分类法标识。 */
      wpName: name,
      /** 按分类法配置选择集合路由。 */
      route: resourceRoute(taxonomy),
      /** 仅层级分类法接受父级字段。 */
      hierarchical: taxonomy.hierarchical,
    };
  }
  for (const name of registry.get_post_types()) {
    const post = registry.get_post_type_object(name);
    if (!post || post._builtin || !post.show_in_rest) continue;
    const config: ResourceConfig = {
      /** 自定义文章复用通用文章工具。 */
      type: "post",
      /** 保留站点注册的文章类型标识。 */
      wpName: name,
      /** 未指定路由段时使用注册标识。 */
      route: resourceRoute(post),
      /** 删除时默认请求移入回收站。 */
      deleteMode: "trash",
      /** 控制父级筛选与赋值。 */
      hierarchical: post.hierarchical,
      /** 核心控制器通过页面属性功能开放菜单顺序。 */
      supportsMenuOrder: registry.post_type_supports(name, "page-attributes"),
    };
    const fields = new Map<string, string>();
    for (const key of registry.get_object_taxonomies(name)) {
      const tax = registry.get_taxonomy(key);
      if (!tax || !tax.show_in_rest) continue;
      if (key === "category") config.categoryField = resourceRoute(tax);
      else if (key === "post_tag") config.tagField = resourceRoute(tax);
      else fields.set(key, resourceRoute(tax));
    }
    if (fields.size) config.taxonomies = Object.fromEntries(fields);
    definitions["post_" + name] = config;
  }
  registerResources(definitions);
}
