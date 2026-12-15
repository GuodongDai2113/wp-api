import { createHash, randomUUID } from "node:crypto";
/** 提供有界 JSON 文件读写与原子发布能力。 */
import { mkdir, open, rename, rm } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

import { assertOutputTargetAbsent, publishFileExclusive } from "./atomic.js";

/** 通用 MCP JSON 输入文件默认允许占用的最大字节数。 */
const DEFAULT_MAX_JSON_FILE_BYTES = 10 * 1024 * 1024;

/** 有界 JSON 文件读取选项。 */
export interface ReadBoundedJsonFileOptions {
  /** JSON 文件允许占用的最大字节数，默认 10 MiB。 */
  maxBytes?: number;
  /** 错误消息中标识当前文件用途的名称。 */
  label?: string;
}

/** JSON 根对象；排除 null 和数组，供单次领域操作复用。 */
export type JsonObject = Record<string, unknown>;

/** JSON 对象数组；供批量领域操作复用。 */
export type JsonObjectArray = JsonObject[];

/** JSON 对象数组文件读取选项。 */
export interface ReadJsonObjectArrayFileOptions extends ReadBoundedJsonFileOptions {
  /** 数组允许包含的最少对象数，默认不限制。 */
  minItems?: number;
  /** 数组允许包含的最多对象数，默认不限制。 */
  maxItems?: number;
}

/** 原子 JSON 文件写入选项。 */
export interface WriteJsonFileAtomicallyOptions {
  /** 最终输出文件路径。 */
  outputFile: string;
  /** 要序列化的 JSON 兼容值。 */
  value: unknown;
  /** 是否允许原子替换已有目标文件。 */
  overwrite?: boolean;
  /** 错误消息中标识当前文件用途的名称。 */
  label?: string;
  /** 原子替换前要求目标文件仍具有的 SHA-256，用于防止覆盖并发本地修改。 */
  expectedExistingSha256?: string;
  /** 是否使用紧凑 JSON，避免深层嵌套数据的缩进导致文件体积膨胀。 */
  compact?: boolean;
}

/** 原子 JSON 文件写入结果。 */
export interface AtomicJsonFileResult {
  /** 已发布文件的绝对路径。 */
  filePath: string;
  /** 已发布文件的 UTF-8 字节数。 */
  bytes: number;
  /** 已发布文件内容的 SHA-256。 */
  sha256: string;
}

/** 有界 JSON 文件读取结果及原始文件摘要。 */
export interface BoundedJsonFileResult {
  /** 解析后的 JSON 值。 */
  value: unknown;
  /** 实际读取的文件字节数。 */
  bytes: number;
  /** 原始文件字节内容的 SHA-256。 */
  sha256: string;
}

/** 校验 JSON 文件大小上限是正安全整数。 */
function normalizeMaxJsonFileBytes(maxBytes: number | undefined): number {
  const normalized = maxBytes ?? DEFAULT_MAX_JSON_FILE_BYTES;
  if (!Number.isSafeInteger(normalized) || normalized <= 0) {
    throw new TypeError("JSON file maxBytes must be a positive safe integer.");
  }
  return normalized;
}

/** 判断未知值是否为非 null、非数组的 JSON 根对象。 */
export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 校验可选数组条目边界，并返回规范化后的限制。 */
function normalizeJsonArrayItemLimit(value: number | undefined, label: string): number | undefined {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
    throw new TypeError(`${label} must be a non-negative safe integer.`);
  }
  return value;
}

/** 读取根节点必须为单个普通对象的有界 JSON 文件。 */
export async function readJsonObjectFile(
  filePath: string,
  options: ReadBoundedJsonFileOptions = {},
): Promise<JsonObject> {
  const label = options.label?.trim() || "JSON object file";
  const value = await readBoundedJsonFile(filePath, { ...options, label });
  if (!isJsonObject(value)) {
    throw new Error(`${label} root must be a JSON object.`);
  }
  return value;
}

/** 读取根节点必须为普通对象数组的有界 JSON 文件，并校验可选条目数量边界。 */
export async function readJsonObjectArrayFile(
  filePath: string,
  options: ReadJsonObjectArrayFileOptions = {},
): Promise<JsonObjectArray> {
  const label = options.label?.trim() || "JSON object array file";
  const minItems = normalizeJsonArrayItemLimit(options.minItems, `${label} minItems`);
  const maxItems = normalizeJsonArrayItemLimit(options.maxItems, `${label} maxItems`);
  if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) {
    throw new TypeError(`${label} minItems must not exceed maxItems.`);
  }
  const value = await readBoundedJsonFile(filePath, { maxBytes: options.maxBytes, label });
  if (!Array.isArray(value) || value.some((item) => !isJsonObject(item))) {
    throw new Error(`${label} root must be an array containing only JSON objects.`);
  }
  if (minItems !== undefined && value.length < minItems) {
    throw new Error(`${label} must contain at least ${minItems} object${minItems === 1 ? "" : "s"}.`);
  }
  if (maxItems !== undefined && value.length > maxItems) {
    throw new Error(`${label} must contain at most ${maxItems} objects.`);
  }
  return value as JsonObjectArray;
}

/** 以分块方式计算普通文件的 SHA-256。 */
async function calculateFileSha256(filePath: string, label: string): Promise<string> {
  const file = await open(filePath, "r");
  const hash = createHash("sha256");
  try {
    const fileStats = await file.stat();
    if (!fileStats.isFile()) {
      throw new Error(`${label} path must point to a regular file: ${filePath}`);
    }
    while (true) {
      const chunk = Buffer.allocUnsafe(64 * 1024);
      const { bytesRead } = await file.read(chunk, 0, chunk.byteLength, null);
      if (bytesRead === 0) {
        return hash.digest("hex");
      }
      hash.update(chunk.subarray(0, bytesRead));
    }
  } finally {
    await file.close();
  }
}

/**
 * 以有界分块方式读取并解析本地 JSON 文件。
 * 调用方仍需根据领域规则校验解析结果的对象、数组及字段形状。
 */
export async function readBoundedJsonFile(
  filePath: string,
  options: ReadBoundedJsonFileOptions = {},
): Promise<unknown> {
  return (await readBoundedJsonFileWithMetadata(filePath, options)).value;
}

/**
 * 以有界分块方式读取并解析本地 JSON 文件，同时返回原始文件摘要。
 * SHA-256 针对文件的原始字节计算，可用于本地并发修改保护。
 */
export async function readBoundedJsonFileWithMetadata(
  filePath: string,
  options: ReadBoundedJsonFileOptions = {},
): Promise<BoundedJsonFileResult> {
  const maxBytes = normalizeMaxJsonFileBytes(options.maxBytes);
  const label = options.label?.trim() || "JSON file";
  const fileHandle = await open(filePath, "r");
  try {
    const fileStats = await fileHandle.stat();
    if (!fileStats.isFile()) {
      throw new Error(`${label} path must point to a regular file: ${filePath}`);
    }
    if (fileStats.size > maxBytes) {
      throw new Error(`${label} exceeds the maximum allowed size of ${maxBytes} bytes.`);
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    while (true) {
      const remainingWithOverflowByte = maxBytes - totalBytes + 1;
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, remainingWithOverflowByte));
      const { bytesRead } = await fileHandle.read(chunk, 0, chunk.byteLength, null);
      if (bytesRead === 0) {
        break;
      }
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new Error(`${label} exceeds the maximum allowed size of ${maxBytes} bytes.`);
      }
      chunks.push(chunk.subarray(0, bytesRead));
    }

    try {
      const contents = Buffer.concat(chunks, totalBytes);
      return {
        value: JSON.parse(contents.toString("utf8")) as unknown,
        bytes: totalBytes,
        sha256: createHash("sha256").update(contents).digest("hex"),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${label} does not contain valid JSON: ${message}`, { cause: error });
    }
  } finally {
    await fileHandle.close();
  }
}

/**
 * 使用同目录临时文件原子写入 UTF-8 JSON；默认两空格缩进，支持紧凑格式。
 * 默认以排他方式发布，只有明确设置 overwrite 时才替换已有文件。
 */
export async function writeJsonFileAtomically({
  outputFile,
  value,
  overwrite = false,
  label = "JSON",
  expectedExistingSha256,
  compact = false,
}: WriteJsonFileAtomicallyOptions): Promise<AtomicJsonFileResult> {
  const serialized = JSON.stringify(value, null, compact ? undefined : 2);
  if (serialized === undefined) throw new Error(`${label} value cannot be serialized as JSON.`);
  return writeJsonChunks({ outputFile, overwrite, label, expectedExistingSha256 }, [serialized + "\n"]);
}

/** 以逐条序列化方式生成有界 JSON 数组，失败后不发布部分文件。 */
export async function writeJsonArrayAtomically(
  options: Omit<WriteJsonFileAtomicallyOptions, "value" | "compact">,
  rows: AsyncIterable<unknown>,
  maxBytes: number,
): Promise<AtomicJsonFileResult> {
  /** 保持两空格缩进及结尾换行，每次只在内存中保留一条序列化记录。 */
  async function* chunks() {
    let first = true;
    yield "[";
    for await (const row of rows) {
      const text = JSON.stringify(row, null, 2);
      if (text === undefined) throw new TypeError("Invalid JSON array entry.");
      yield (first ? "\n" : ",\n") + "  " + text.replaceAll("\n", "\n  ");
      first = false;
    }
    yield first ? "]\n" : "\n]\n";
  }
  return writeJsonChunks(options, chunks(), normalizeMaxJsonFileBytes(maxBytes));
}

/** 统一在同目录暂存数据块，同步更新字节数和摘要，全部成功才原子发布。 */
async function writeJsonChunks(
  {
    outputFile,
    overwrite = false,
    label = "JSON",
    expectedExistingSha256,
  }: Omit<WriteJsonFileAtomicallyOptions, "value" | "compact">,
  chunks: Iterable<string> | AsyncIterable<string>,
  maxBytes = Infinity,
): Promise<AtomicJsonFileResult> {
  const resolvedOutputFile = resolve(outputFile);
  await mkdir(dirname(resolvedOutputFile), { recursive: true });
  if (!overwrite) {
    await assertOutputTargetAbsent(resolvedOutputFile, label);
  }
  if (expectedExistingSha256 !== undefined && !/^[a-f0-9]{64}$/.test(expectedExistingSha256)) {
    throw new TypeError(`${label} expectedExistingSha256 must be a lowercase SHA-256 value.`);
  }
  const temporaryFile = resolve(dirname(resolvedOutputFile), `.${basename(resolvedOutputFile)}.${randomUUID()}.tmp`);
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    const file = await open(temporaryFile, "wx");
    try {
      for await (const chunk of chunks) {
        const data = Buffer.from(chunk);
        bytes += data.length;
        if (bytes > maxBytes) throw new Error(`${label} exceeds the maximum allowed size of ${maxBytes} bytes.`);
        hash.update(data);
        await file.writeFile(data);
      }
      await file.sync();
    } finally {
      await file.close();
    }
    if (overwrite) {
      if (
        expectedExistingSha256 !== undefined &&
        (await calculateFileSha256(resolvedOutputFile, label)) !== expectedExistingSha256
      ) {
        throw new Error(`${label} file changed before atomic replacement: ${resolvedOutputFile}`);
      }
      await rename(temporaryFile, resolvedOutputFile);
    } else {
      await publishFileExclusive(temporaryFile, resolvedOutputFile, label);
    }

    return {
      filePath: resolvedOutputFile,
      bytes,
      sha256: hash.digest("hex"),
    };
  } catch (error) {
    await rm(temporaryFile, { force: true }).catch(() => undefined);
    throw error;
  }
}
