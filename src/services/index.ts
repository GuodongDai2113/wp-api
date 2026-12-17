/** 仅导出原生业务，拓展由私有服务入口装配。 */
export * from "./base/index.js";
export * as base from "./base/index.js";
/** 可独立复用的纯正文处理函数，不注册任何业务工具。 */
export * as contentUtils from "./support/content-utils/index.js";

/** 仅公开扩展需要的资源操作，注册表本身由宿主管理。 */
export {
  registerPostType,
  registerTaxonomy,
  resolveResourceTarget,
  getResourceConfig,
  getResourceNames,
  getResourceTargetConfig,
  type ResourceMetaHooks,
} from "./base/resources/definitions.js";
export * from "./base/resources/service.js";
export * from "./base/schema/service.js";
export * from "./base/packages/service.js";
export { updateSettings } from "./base/settings/service.js";
export { compactObject } from "./support/objects.js";
export { assertPositiveId, assertPerPage, assertUniquePositiveIds } from "./support/validation.js";

/** 扩展批量写入复用宿主的大小限制和 SDK 回执处理。 */
export { batchLimits } from "./base/batch-execution.js";
export {
  executeWordPressBatch,
  normalizeWordPressBatchError,
  type WordPressBatchError,
  type Pagination,
} from "@jellydai/wp-ts-sdk/includes";
