/** 工具允许选择的响应字段。 */
export interface ResourceFieldInput {
  /** 精确字段路径，支持 content.raw、meta.key 等点分隔对象路径；不支持数组索引。 */
  fields?: string[];
}

/** 校验字段路径并去重，缺省时读取完整响应。 */
export function validateFields(input: ResourceFieldInput): string[] | undefined {
  if (input.fields !== undefined) {
    if (
      !Array.isArray(input.fields) ||
      input.fields.length === 0 ||
      input.fields.some(
        (field) =>
          typeof field !== "string" ||
          !/^[a-zA-Z_][a-zA-Z0-9_-]*(\.[a-zA-Z_][a-zA-Z0-9_-]*)*$/.test(field) ||
          field.split(".").some((part) => ["__proto__", "prototype", "constructor"].includes(part)),
      )
    ) {
      throw new TypeError("fields must contain one or more safe dot-separated object field paths.");
    }
    return [...new Set(input.fields)];
  }
  return undefined;
}

/**
 * 按字段路径进行本地兜底投影，不依赖上游支持 _fields。
 * 保留缺失与 null 的区别、raw/rendered 原值；禁止原型链读取，不展开数组子字段。
 */
export function projectResource<T extends Record<string, unknown>>(
  entity: T,
  fields: readonly string[] | undefined,
): T {
  if (!fields) return entity;
  const output: Record<string, unknown> = {};
  for (const field of [...fields].sort((a, b) => a.split(".").length - b.split(".").length)) {
    const parts = field.split(".");
    let source: unknown = entity;
    let found = true;
    for (const part of parts) {
      if (typeof source !== "object" || source === null || Array.isArray(source) || !Object.hasOwn(source, part)) {
        found = false;
        break;
      }
      source = (source as Record<string, unknown>)[part];
    }
    if (!found) continue;
    let target = output;
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      if (Object.hasOwn(target, part)) {
        // 已选父字段包含完整子树，不再修改或复用上游对象作为写入目标。
        if (fields.includes(parts.slice(0, index + 1).join("."))) break;
      }
      if (index === parts.length - 1) target[part] = source;
      else {
        target[part] ??= {};
        target = target[part] as Record<string, unknown>;
      }
    }
  }
  return output as T;
}

/**
 * 将本地精确路径转换为上游顶层字段集合。
 * 部分站点的 REST 扩展只识别顶层 _fields，直接发送嵌套路径会漏掉整个对象；
 * 先读取父对象，再由 projectResource 精确筛选子字段，避免静默丢失尺寸或 meta。
 */
export function toRestFields(fields: readonly string[] | undefined): string | undefined {
  return fields ? [...new Set(fields.map((field) => field.split(".")[0]))].join(",") : undefined;
}
