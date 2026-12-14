import type { RestResponse } from "../../core/index.js";

/** 业务列表要求的完整分页信息。 */
export interface Pagination {
  /** 当前筛选条件下的总记录数。 */
  total: number;
  /** 当前筛选条件下的总页数。 */
  totalPages: number;
}

/** 对外保持稳定的业务列表结构。 */
export interface ListResult<T = unknown> {
  /** 本页实体数组。 */
  items: T[];
  /** 已验证的分页元数据。 */
  pagination: Pagination;
}

/** 将分页 REST 响应转换为业务列表；缺失分页头时拒绝伪造统计结果。 */
export function toListResult<T>(response: RestResponse<T[]>): ListResult<T> {
  if (!Array.isArray(response.data)) throw new TypeError("Expected an array in the WordPress list response.");
  const { total, totalPages } = response.pagination ?? {};
  if (total === undefined || totalPages === undefined) {
    throw new Error("WordPress list response is missing pagination headers.");
  }
  return { items: response.data, pagination: { total, totalPages } };
}

/** 原生插件和主题接口返回完整集合；无分页头时根据完整数组计算统计信息。 */
export function toPackageListResult<T>(response: RestResponse<T[]>): ListResult<T> {
  if (!Array.isArray(response.data)) throw new TypeError("Expected an array in the package list response.");
  return toListResult({
    ...response,
    pagination: {
      total: response.pagination?.total ?? response.data.length,
      totalPages: response.pagination?.totalPages ?? (response.data.length ? 1 : 0),
    },
  });
}
