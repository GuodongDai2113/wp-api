import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { isJsonObject, type JsonObject } from "../../../includes/objects.js";
import { readLocalFileWithinLimit } from "./binary.js";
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

/** JSON 对象数组文件读取选项。 */
export interface ReadJsonObjectArrayFileOptions extends ReadBoundedJsonFileOptions {
  /** 数组允许包含的最少对象数，默认不限制。 */
  minItems?: number;
  /** 数组允许包含的最多对象数，默认不限制。 */
  maxItems?: number;
}

/** 原子 JSON 文件写入选项。 */
export interface WriteJsonArrayOptions {
  /** 最终输出文件路径。 */
  outputFile: string;
  /** 是否允许原子替换已有目标文件。 */
  overwrite?: boolean;
  /** 错误消息中标识当前文件用途的名称。 */
  label?: string;
  /** 原子替换前要求目标文件仍具有的 SHA-256，用于防止覆盖并发本地修改。 */
  expectedExistingSha256?: string;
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

/** 校验 JSON 文件大小上限是正安全整数。 */
function normalizeMaxJsonFileBytes(maxBytes: number | undefined): number {
  const normalized = maxBytes ?? DEFAULT_MAX_JSON_FILE_BYTES;
  if (!Number.isSafeInteger(normalized) || normalized <= 0) {
    throw new TypeError("JSON file maxBytes must be a positive safe integer.");
  }
  return normalized;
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
): Promise<JsonObject[]> {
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
  return value as JsonObject[];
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

/** 复用普通文件的有界读取，解析 JSON 后由调用方检查根节点及条目类型。 */
async function readBoundedJsonFile(filePath: string, options: ReadBoundedJsonFileOptions): Promise<unknown> {
  const label = options.label?.trim() || "JSON file";
  const contents = await readLocalFileWithinLimit(filePath, normalizeMaxJsonFileBytes(options.maxBytes), label);
  try {
    return JSON.parse(contents.toString("utf8")) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} does not contain valid JSON: ${message}`, { cause: error });
  }
}

/** 以逐条序列化方式生成有界 JSON 数组，失败后不发布部分文件。 */
export async function writeJsonArrayAtomically(
  options: WriteJsonArrayOptions,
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
  { outputFile, overwrite = false, label = "JSON", expectedExistingSha256 }: WriteJsonArrayOptions,
  chunks: AsyncIterable<string>,
  maxBytes: number,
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
