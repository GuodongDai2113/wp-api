import { registerExtensionDefinitions } from "../support/extension-scope.js";
/** 声明内置拓展及其归属，由当前实例的拓展配置决定能力可见性。 */
import { registerResources } from "../base/resources/definitions.js";
import { registerSchemas } from "../base/schema/service.js";
import { registerEditorSchema } from "./editor/index.js";
import { registerSeoSchemaHook } from "./seo/schema-hook.js";
import { registerElementorSchemaHook } from "./elementor/schema-hook.js";
import { PRODUCT_RESOURCES } from "./product/index.js";
import { ELEMENTOR_RESOURCES } from "./elementor/resources.js";
import { createExtensionSchemas as productSchemas } from "./product/schemas.js";
import { createExtensionSchemas as elementorSchemas } from "./elementor/schemas.js";
import { createExtensionSchemas as seoSchemas } from "./seo/schemas.js";
import { createExtensionSchemas as inquiriesSchemas } from "./inquiries/schemas.js";
registerExtensionDefinitions("product", () => {
  registerResources(PRODUCT_RESOURCES);
  registerSchemas(productSchemas());
});
registerExtensionDefinitions("elementor", () => {
  registerResources(ELEMENTOR_RESOURCES);
  registerSchemas(elementorSchemas());
  registerElementorSchemaHook();
});
registerExtensionDefinitions("seo", () => {
  registerSchemas(seoSchemas());
  registerSeoSchemaHook();
});
registerExtensionDefinitions("inquiries", () => registerSchemas(inquiriesSchemas()));
registerExtensionDefinitions("editor", () => registerEditorSchema());
export * as seo from "./seo/index.js";
export * as elementor from "./elementor/index.js";
export * as inquiries from "./inquiries/index.js";
export * as product from "./product/index.js";
export * as editor from "./editor/index.js";
/** 安装拓展使用独立出口，避免覆盖基础 packages 查询与启停服务。 */
export * as packageInstaller from "./packages/index.js";
