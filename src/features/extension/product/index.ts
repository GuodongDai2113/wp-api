import type { ResourceConfig } from "../../base/resources/definitions.js";

/** 构造 Catalog 旧字段的写入校验和导出过滤 Hook，规则仅存在于本拓展。 */
function catalogMetaHooks(keys: readonly string[], message: string): Pick<ResourceConfig, "validateMeta" | "exportMeta"> {
  return {
    /** 写入旧字段时拒绝整个操作，避免隐式迁移或覆盖。 */
    validateMeta(meta) {
      const retired = keys.filter(key => Object.hasOwn(meta, key));
      if (retired.length) throw new Error(`Unsupported Jelly Catalog meta: ${retired.join(", ")}. ${message}`);
    },
    /** 导出时过滤旧字段，保留当前字段和用户自定义字段。 */
    exportMeta(meta) {
      return Object.fromEntries(Object.entries(meta).filter(([key]) => !keys.includes(key)));
    }
  };
}

/** Jelly Catalog 为通用 CRUD 提供的产品、分类和元数据规则。 */
export const PRODUCT_RESOURCES = {
  /** 产品复用内容 CRUD，并使用 Catalog 分类字段。 */
  products: {
    /** 资源属于文章类型。 */
    type: "post",
    /** 原生 REST 下的产品路径。 */
    route: "product",
    /** 默认移入回收站。 */
    deleteMode: "trash",
    /** 分类参数对应的 REST 字段。 */
    categoryField: "product_cat",
    ...catalogMetaHooks(["product_sku"], "Use _product_sku for products.")
  },
  /** 产品分类复用 taxonomy CRUD。 */
  "product-categories": {
    /** 资源属于分类法。 */
    type: "taxonomy",
    /** 产品分类的 REST 路径。 */
    route: "product_cat",
    /** 分类删除只能永久执行。 */
    deleteMode: "force",
    ...catalogMetaHooks(["category_cta_button_text", "category_inherit_parent_content"], "Use category_cta_title for category CTA; parent content inheritance is no longer supported.")
  }
} as const;
