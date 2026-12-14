/** 仅导出原生业务，拓展由私有服务入口装配。 */
export * from "./base/index.js";
export * as base from "./base/index.js";
/** 可独立复用的纯正文处理函数，不注册任何业务工具。 */
export * as contentUtils from "./support/content-utils/index.js";
