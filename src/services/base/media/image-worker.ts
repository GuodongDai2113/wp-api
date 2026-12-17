import { buffer } from "node:stream/consumers";
import { calculateWebpDimensions, type ImageDimensions } from "./image.js";
import sharp, { type Metadata } from "sharp";

/** WebP 输出质量，与参考插件 `convert_to_webp` 的设置保持一致。 */
const WEBP_QUALITY = 85;

/** Sharp 解码时允许的最大像素数，用于限制异常图片造成的内存消耗。 */
const MAX_INPUT_PIXELS = 100_000_000;

/** 根据 EXIF 方向返回自动校正后的图片宽高。 */
function readOrientedDimensions(metadata: Metadata): ImageDimensions {
  if (!metadata.width || !metadata.height) {
    throw new Error("The local image does not contain readable width and height metadata.");
  }

  const swapsAxes = metadata.orientation !== undefined && metadata.orientation >= 5 && metadata.orientation <= 8;

  return swapsAxes
    ? { width: metadata.height, height: metadata.width }
    : { width: metadata.width, height: metadata.height };
}

/** 仅在独立进程中解码一张图片，标准输入和输出只传输二进制数据。 */
async function convertToWebp(): Promise<void> {
  const bytes = await buffer(process.stdin);
  const image = sharp(bytes, {
    failOn: "error",
    limitInputPixels: MAX_INPUT_PIXELS,
  });
  const metadata = await image.metadata();
  const orientedDimensions = readOrientedDimensions(metadata);
  const outputDimensions = calculateWebpDimensions(orientedDimensions.width, orientedDimensions.height);
  const shouldResize =
    outputDimensions.width !== orientedDimensions.width || outputDimensions.height !== orientedDimensions.height;

  let pipeline = image.autoOrient();
  if (shouldResize) {
    pipeline = pipeline.resize(outputDimensions.width, outputDimensions.height, {
      fit: "fill",
    });
  }

  const webpBytes = await pipeline.webp({ quality: WEBP_QUALITY }).toBuffer();
  process.stdout.write(webpBytes);
}

// 错误通过标准错误流报告，非零退出码让调用方丢弃不完整的输出。
try {
  await convertToWebp();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
