import { z } from "zod";

/** 查询响应中的字面字符查找参数；路径采用 JSON Pointer，空路径表示整个响应。 */
export const queryFindSchema = z
  .object({
    /** 要查找的原样文本，保留空格，不解释正则表达式。 */
    text: z.string().min(1).describe("Literal text in string values."),
    /** 是否区分大小写，默认不区分。 */
    caseSensitive: z.boolean().optional(),
    /** 限定响应中的子树路径，支持数组索引和 JSON Pointer 转义。 */
    paths: z
      .array(z.string().regex(/^(?:\/(?:[^~]|~[01])*)*$/))
      .min(1)
      .optional()
      .describe("JSON Pointer subtrees, e.g. /items/0/content. Empty path selects all."),
    /** 命中分页偏移，默认从第一处命中开始。 */
    offset: z.number().int().nonnegative().optional(),
    /** 返回命中数量，默认二十处；总数和下一偏移始终明确返回。 */
    limit: z.number().int().min(1).max(200).optional(),
    /** 每处命中前后保留的字符数，默认四十个 UTF-16 代码单元。 */
    context: z.number().int().min(0).max(500).optional(),
  })
  .strict();

/** 已校验的字符查找选项。 */
export type QueryFindInput = z.infer<typeof queryFindSchema>;

/** 遍历本次响应的字符串值，返回精确路径、原文偏移和短片段，不修改原始数据。 */
export function findQueryText(data: unknown, input: QueryFindInput) {
  const options = queryFindSchema.parse(input);
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 20;
  const context = options.context ?? 40;
  const pattern = new RegExp(options.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options.caseSensitive ? "gu" : "giu");
  const matches: {
    /** 命中字符串的 JSON Pointer 路径。 */ path: string;
    /** 从零开始的 UTF-16 代码单元偏移。 */ start: number;
    /** 命中结束位置，不包含该位置。 */ end: number;
    /** 片段在原字符串中的起始位置。 */ snippetStart: number;
    /** 包含命中及有限上下文的原文片段。 */ snippet: string;
  }[] = [];
  let total = 0;
  /** 按原响应顺序递归扫描，仅搜索指定子树中的字符串值。 */
  function visit(value: unknown, path: string): void {
    if (typeof value === "string") {
      if (options.paths && !options.paths.some((root) => path === root || path.startsWith(`${root}/`))) return;
      pattern.lastIndex = 0;
      for (const match of value.matchAll(pattern)) {
        const index = total++;
        if (index < offset || matches.length >= limit) continue;
        const start = match.index;
        const end = start + match[0].length;
        const snippetStart = Math.max(0, start - context);
        matches.push({ path, start, end, snippetStart, snippet: value.slice(snippetStart, end + context) });
      }
    } else if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        visit(child, `${path}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`);
      }
    }
  }
  visit(data, "");
  return {
    scope: "current_response",
    total,
    returned: matches.length,
    nextOffset: offset + matches.length < total ? offset + matches.length : null,
    matches,
    ...(data !== null && typeof data === "object" && Object.hasOwn(data, "pagination")
      ? { pagination: (data as Record<string, unknown>).pagination }
      : {}),
  };
}
