export type { RestRequester, BatchRequester } from "./contracts/client.js";
export * from "./errors/index.js";
export { normalizeBaseUrl } from "./rest/url.js";
export { WordPressClient, type WordPressClientOptions } from "./client.js";
export type {
  CommunicationOptions,
  RestRequest,
  HttpMethod,
  QueryParameters,
  QueryPrimitive,
  QueryValue,
} from "./contracts/request.js";
export type { RestResponse, ResponsePagination, ResponseType } from "./contracts/response.js";
export type {
  BatchRequestItem,
  BatchOptions,
  BatchResult,
  BatchResultItem,
  BatchValidationMode,
} from "./contracts/batch.js";
export type {
  AuthenticationConfig,
  BasicAuthenticationConfig,
  BearerAuthenticationConfig,
} from "./transport/authentication.js";
export type { FetchImplementation } from "./transport/http.js";

export type { WordPressBatchSubresponse } from "./contracts/batch.js";
export { createBatchRequest, chunkBatchEntries, type BatchLimits, batchItemResponse } from "./rest/batch.js";

/** 本地 JSON 客户管理和客户实体装配入口。 */
export * from "./accounts/registry.js";
export * from "./accounts/store.js";
