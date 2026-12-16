import type { RestRequest } from "./request.js";
import type { RestResponse } from "./response.js";
import type { BatchOptions, BatchRequestItem, BatchResult } from "./batch.js";

/** 站点对象读写所需的最小通信能力，无需本地账号或客户端内部状态。 */
export interface RestRequester {
  /** 发送一次请求并返回带分页信息的统一响应。 */
  request<TData = unknown, TBody = unknown>(request: RestRequest<TBody>): Promise<RestResponse<TData>>;
}

/** 批量操作单独依赖的通信能力。 */
export interface BatchRequester {
  /** 发送一批子请求，并按输入顺序返回各项结果。 */
  batch<TData = unknown>(items: readonly BatchRequestItem[], options?: BatchOptions): Promise<BatchResult<TData>>;
}
