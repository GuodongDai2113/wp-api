import { extname } from "node:path";

/** 校验本地插件或主题包的文件名必须使用 `.zip` 扩展名。 */
export function assertZipFilename(filePath: string, packageKind: string): void {
  if (extname(filePath).toLowerCase() !== ".zip") {
    throw new Error(`${packageKind} package must be a .zip file.`);
  }
}

/** 校验插件或主题包的内容具有常见 ZIP 文件头，避免仅依赖扩展名。 */
export function assertZipSignature(data: Buffer, packageKind: string): void {
  const hasZipSignature = data.length >= 4
    && data[0] === 0x50
    && data[1] === 0x4b
    && (
      (data[2] === 0x03 && data[3] === 0x04)
      || (data[2] === 0x05 && data[3] === 0x06)
      || (data[2] === 0x07 && data[3] === 0x08)
    );
  if (!hasZipSignature) {
    throw new Error(`${packageKind} package is not a valid ZIP file.`);
  }
}
