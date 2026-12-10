/** 分层业务出口，并由拓展入口装配当前内置拓展。 */
export * from "./base/index.js";
export * from "./extension/index.js";
export * as base from "./base/index.js";
export * as extension from "./extension/index.js";
/** 可独立复用的纯正文处理函数，不注册任何业务工具。 */
export * as contentUtils from "./support/content-utils/index.js";
