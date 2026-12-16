/** 统一导出 WordPress 核心对象、注册配置与查询模型。 */
export * from "./post.js";
export * from "./post-type.js";
export * from "./post-query.js";
export * from "./term.js";
export * from "./taxonomy.js";
export * from "./term-query.js";
export * from "./tax-query.js";
export * from "./object-type.js";
export * from "./registry.js";
export * from "./wordpress.js";
export * from "./rest/entities.js";
export type { PostQueryArgs, TermQueryArgs } from "./rest/query-adapter.js";
export type { PostWriteFields, PostUpdateFields, TermWriteFields, TermUpdateFields } from "./rest/write-fields.js";

/** 站点 REST 操作与公共输入、输出类型。 */
export * from "./rest/index.js";
