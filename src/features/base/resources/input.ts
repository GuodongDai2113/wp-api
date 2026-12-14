import { readLocalFileWithinLimit } from "../../support/files/binary.js";
/** 解析正文内联值与本地文件输入。 */

/** 正文文件和已解析正文默认允许占用的最大 UTF-8 字节数。 */
const DEFAULT_MAX_CONTENT_BYTES = 25 * 1024 * 1024;

/** 资源写入服务支持的正文来源与读取限制。 */
export interface ContentInputOptions {
  /** 调用方直接传入的正文内容。 */
  content?: string;
  /** 保存正文内容的本地文件路径。 */
  contentFile?: string;
  /** 正文允许占用的最大 UTF-8 字节数，默认 25 MiB。 */
  maxBytes?: number;
}

/** 校验正文大小上限必须是正安全整数。 */
function normalizeMaxContentBytes(maxBytes: number | undefined): number {
  const normalized = maxBytes ?? DEFAULT_MAX_CONTENT_BYTES;
  if (!Number.isSafeInteger(normalized) || normalized <= 0) {
    throw new TypeError("Content maxBytes must be a positive safe integer.");
  }
  return normalized;
}

/** 校验内存中的正文没有超过配置的 UTF-8 字节上限。 */
function assertContentWithinLimit(content: string, maxBytes: number, source: string): void {
  if (Buffer.byteLength(content, "utf8") > maxBytes) {
    throw new Error(`${source} exceeds the maximum allowed size of ${maxBytes} bytes.`);
  }
}

/** 校验资源正文输入，优先使用内联值，否则有界读取本地文件。 */
export async function resolveContentInput({
  content,
  contentFile,
  maxBytes
}: ContentInputOptions = {}): Promise<string | undefined> {
  const contentLimit = normalizeMaxContentBytes(maxBytes);
  if (content !== undefined && typeof content !== "string") {
    throw new TypeError("Content must be a string.");
  }
  if (contentFile !== undefined && (typeof contentFile !== "string" || !contentFile.trim())) {
    throw new TypeError("Content file must be a non-blank path.");
  }
  if (typeof content === "string") {
    assertContentWithinLimit(content, contentLimit, "Inline content");
    return content;
  }

  if (contentFile) {
    return (await readLocalFileWithinLimit(contentFile, contentLimit, "Content file")).toString("utf8");
  }

  return undefined;
}
