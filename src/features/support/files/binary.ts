import { open } from "node:fs/promises";

/** 转义 Content-Disposition 文件名中的特殊字符。 */
export function escapeContentDispositionFilename(filename: string): string {
  return filename.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** 在读取前后检查本地普通文件大小，并返回不超过指定上限的字节。 */
export async function readLocalFileWithinLimit(filePath: string, maxBytes: number, fileKind: string): Promise<Buffer> {
  const fileHandle = await open(filePath, "r");
  try {
    const fileStats = await fileHandle.stat();
    if (!fileStats.isFile()) {
      throw new Error(`${fileKind} path must point to a regular file: ${filePath}`);
    }
    if (fileStats.size > maxBytes) {
      throw new Error(`${fileKind} exceeds the maximum allowed size of ${maxBytes} bytes.`);
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    while (true) {
      const remainingWithOverflowByte = maxBytes - totalBytes + 1;
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, remainingWithOverflowByte));
      const { bytesRead } = await fileHandle.read(chunk, 0, chunk.byteLength, null);
      if (bytesRead === 0) {
        return Buffer.concat(chunks, totalBytes);
      }
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new Error(`${fileKind} exceeds the maximum allowed size of ${maxBytes} bytes.`);
      }
      chunks.push(chunk.subarray(0, bytesRead));
    }
  } finally {
    await fileHandle.close();
  }
}
