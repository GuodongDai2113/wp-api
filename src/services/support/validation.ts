/** 校验数值是可安全传给 WordPress REST API 的正整数。 */
export function assertPositiveId(id: unknown, label: string): asserts id is number {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }
}

/** 校验可选分页大小符合 WordPress REST API 的 1 到 100 边界。 */
export function assertPerPage(perPage: number | undefined): void {
  if (perPage !== undefined && (!Number.isSafeInteger(perPage) || perPage < 1 || perPage > 100)) {
    throw new Error("Items per page must be between 1 and 100.");
  }
}

/** 校验可选 ID 白名单只包含互不重复的正整数。 */
export function assertUniquePositiveIds(ids: number[] | undefined, label: string): void {
  if (ids === undefined) {
    return;
  }
  if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error(`${label} must contain only positive integers.`);
  }
  if (new Set(ids).size !== ids.length) {
    throw new Error(`${label} must not contain duplicate IDs.`);
  }
}

/** 校验可清空 ID 是非负安全整数。 */
export function assertOptionalNonNegativeId(id: number | undefined, label: string): void {
  if (id !== undefined && (!Number.isSafeInteger(id) || id < 0)) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
}

/** 验证 WordPress 使用的 ISO 时间，避免无效日期被自动滚动到下个月。 */
export function assertDateTime(value: unknown, label: string): void {
  if (value === undefined) return;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw new TypeError(label + " must be an ISO 8601 date-time.");
}
