import { execFile } from "node:child_process";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

/** 需要在上传前转换为 WebP 的源 MIME 类型。 */
const WEBP_SOURCE_CONTENT_TYPES = new Set(["image/jpeg", "image/png"]);

/** 图片宽高。 */
export interface ImageDimensions {
  /** 图片宽度，单位为像素。 */
  width: number;
  /** 图片高度，单位为像素。 */
  height: number;
}

/** 已准备好发送给 WordPress 的媒体二进制数据。 */
export interface PreparedMediaImage {
  /** 上传使用的文件名。 */
  filename: string;
  /** 上传使用的 MIME 类型。 */
  contentType: string;
  /** 上传使用的二进制内容。 */
  bytes: Buffer;
  /** 是否在本地完成了 WebP 转换。 */
  convertedToWebp: boolean;
}

/**
 * 按参考插件的规则计算 WebP 输出尺寸。
 *
 * 正方形且边长大于 800 像素时固定为 800×800；任一边达到 4000
 * 像素时缩至 50%，否则任一边达到 2000 像素时缩至 80%。
 */
export function calculateWebpDimensions(width: number, height: number): ImageDimensions {
  if (width === height && width > 800) {
    return { width: 800, height: 800 };
  }

  if (width >= 4000 || height >= 4000) {
    return {
      width: Math.trunc(width * 0.5),
      height: Math.trunc(height * 0.5),
    };
  }

  if (width >= 2000 || height >= 2000) {
    return {
      width: Math.trunc(width * 0.8),
      height: Math.trunc(height * 0.8),
    };
  }

  return { width, height };
}

/** 每次转换启动一个短生命周期的 Node 进程，等待进程退出并关闭管道后才返回图片。 */
function convertInChildProcess(bytes: Buffer): Promise<Buffer> {
  const worker = fileURLToPath(new URL("./image-worker.js", import.meta.url));
  return new Promise((resolve, reject) => {
    // 子进程提前退出时，写入管道也可能失败，优先保留子进程报告的解码错误。
    let inputError: Error | undefined;
    const child = execFile(
      process.execPath,
      [worker],
      {
        /** 禁止按文本解码 WebP 数据。 */
        encoding: "buffer",
        /** 限制异常输出占用的内存。 */
        maxBuffer: 64 * 1024 * 1024,
        /** 转换超时后结束进程，由上传层回退到原文件。 */
        timeout: 60_000,
        /** Windows 下不显示独立的控制台窗口。 */
        windowsHide: true,
      },
      (error, output) => {
        if (error || inputError) return reject(error ?? inputError);
        if (output.toString("ascii", 0, 4) !== "RIFF" || output.toString("ascii", 8, 12) !== "WEBP") {
          return reject(new Error("Invalid WebP output from image process."));
        }
        resolve(output);
      },
    );
    child.stdin?.once("error", (error) => {
      inputError = error;
    });
    child.stdin?.end(bytes);
  });
}

/** 把原文件名的位图扩展名替换为 `.webp`。 */
function buildWebpFilename(filename: string): string {
  const extension = extname(filename);
  const stem = extension.length > 0 ? filename.slice(0, -extension.length) : filename;
  return `${stem}.webp`;
}

/**
 * 在内存中准备媒体上传内容。
 *
 * JPEG 与 PNG 会先自动校正 EXIF 方向，再按参考插件的阈值缩放并以质量
 * 85 转换为 WebP；GIF、AVIF 和现有 WebP 保持原样，避免动画丢失或重复
 * 有损压缩。整个过程不创建临时文件。
 */
export async function prepareMediaImage(
  bytes: Buffer,
  filename: string,
  sourceContentType: string,
): Promise<PreparedMediaImage> {
  if (!WEBP_SOURCE_CONTENT_TYPES.has(sourceContentType)) {
    return {
      filename,
      contentType: sourceContentType,
      bytes,
      convertedToWebp: false,
    };
  }

  try {
    const webpBytes = await convertInChildProcess(bytes);
    return {
      filename: buildWebpFilename(filename),
      contentType: "image/webp",
      bytes: webpBytes,
      convertedToWebp: true,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to compress the local image as WebP: ${reason}`, { cause: error });
  }
}
