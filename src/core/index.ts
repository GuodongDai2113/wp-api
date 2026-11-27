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
export type {
  RestResponse,
  ResponsePagination,
  ResponseType,
} from "./contracts/response.js";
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

export { createBatchRequest } from "./rest/batch.js";
