/** 公开账号适配和服务入口，客户端与原生资源接口由 SDK 提供。 */
export * from "./accounts/index.js";
export * from "./services/index.js";

/** 扩展复用宿主的 SDK 实例，避免多份依赖导致异常类型判断失效。 */
export { WordPressClient, HttpError, type RestResponse, type QueryParameters } from "@jellydai/wp-ts-sdk/client";
