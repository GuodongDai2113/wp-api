import { constants } from "node:fs";
/** 提供文件排他发布相关的原子操作。 */
import { access, link, rm } from "node:fs/promises";

/** 提前检查输出目标不存在，避免在常见冲突场景下执行无用工作。 */
export async function assertOutputTargetAbsent(filePath: string, label: string): Promise<void> {
  try {
    await access(filePath, constants.F_OK);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code === "ENOENT") return;
    throw error;
  }
  throw new Error(`${label} output file already exists: ${filePath}`);
}

/** 通过同目录硬链接原子发布临时文件，并保证不会覆盖已有目标。 */
export async function publishFileExclusive(temporaryFile: string, outputFile: string, label: string): Promise<void> {
  try {
    await link(temporaryFile, outputFile);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code === "EEXIST") throw new Error(`${label} output file already exists: ${outputFile}`, { cause: error });
    throw error;
  }
  await rm(temporaryFile, { force: true });
}
