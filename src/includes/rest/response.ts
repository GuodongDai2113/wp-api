import type { RestResponse } from "../../core/index.js";

/** WordPress 分页响应头中的统计信息。 */
export interface Pagination {
  /** 当前筛选条件下的总记录数。 */
  total: number;
  /** 当前筛选条件下的总页数。 */
  totalPages: number;
}

/** 单页 REST 记录与分页统计。 */
export interface ListResult<T = unknown> {
  /** 本页实体数组。 */
  items: T[];
  /** 已验证的分页元数据。 */
  pagination: Pagination;
}

/** 将分页 REST 响应转换为单页结果；缺失分页头时拒绝伪造统计结果。 */
export function toListResult<T>(response: RestResponse<T[]>): ListResult<T> {
  if (!Array.isArray(response.data)) throw new TypeError("Expected an array in the WordPress list response.");
  const { total, totalPages } = response.pagination ?? {};
  if (total === undefined || totalPages === undefined) {
    throw new Error("WordPress list response is missing pagination headers.");
  }
  return { items: response.data, pagination: { total, totalPages } };
}
