/** Elementor 模板库向基础 CRUD 注入的内容资源。 */
export const ELEMENTOR_RESOURCES = {
  /** Elementor 模板库复用文章类型资源操作。 */
  elementor_library: {
    /** 模板使用内容实体。 */
    type: "post",
    /** 模板库的原生 REST 路径。 */
    route: "elementor_library",
    /** 默认将模板移入回收站。 */
    deleteMode: "trash"
  }
} as const;
