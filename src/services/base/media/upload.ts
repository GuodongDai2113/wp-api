import { createWordPress } from "@jellydai/wp-ts-sdk/includes";
import { nativeMedia } from "./adapter.js";
import { basename, extname } from "node:path";
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";

import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { prepareMediaImage } from "./image.js";
import type { MediaUploadInput, MediaUploadPayload } from "./service.js";

/** 本地图片压缩最多读取 32 MiB 源数据；超出预算原样上传，不限制 WordPress 可接收的文件大小。 */
const MAX_IMAGE_COMPRESSION_BYTES = 32 * 1024 * 1024;

/** 常见媒体扩展名的 MIME 提示表，并非允许列表；未知类型也交给 WordPress 校验。 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".jpe": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".ico": "image/x-icon",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".avi": "video/avi",
  ".mpg": "video/mpeg",
  ".mpeg": "video/mpeg",
  ".mpe": "video/mpeg",
  ".wmv": "video/x-ms-wmv",
  ".mkv": "video/x-matroska",
  ".3gp": "video/3gpp",
  ".3g2": "video/3gpp2",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".m4b": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".flac": "audio/flac",
  ".opus": "audio/ogg",
  ".wma": "audio/x-ms-wma",
  ".mid": "audio/midi",
  ".midi": "audio/midi",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".rtf": "application/rtf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pps": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".odp": "application/vnd.oasis.opendocument.presentation",
  ".epub": "application/epub+zip",
  ".zip": "application/zip",
  ".7z": "application/x-7z-compressed",
  ".rar": "application/rar",
  ".tar": "application/x-tar",
  ".gz": "application/x-gzip",
};

/** 上传本地普通文件，由 WordPress 决定格式与大小限制；仅 JPEG/PNG 尝试压缩，multipart 保留中文文件名。 */
export async function uploadMediaFile(client: WordPressClient, input: MediaUploadInput): Promise<MediaUploadPayload> {
  const contentType = CONTENT_TYPES[extname(input.filePath).toLowerCase()] ?? "application/octet-stream";
  if (!(await stat(input.filePath)).isFile()) throw new Error("Media path must point to a regular file.");
  let filename = basename(input.filePath);
  // 非压缩文件使用文件支持的 Blob，避免视频等大文件被完整读入内存。
  let file = await openAsBlob(input.filePath, { type: contentType });
  if ((contentType === "image/jpeg" || contentType === "image/png") && file.size <= MAX_IMAGE_COMPRESSION_BYTES) {
    try {
      const prepared = await prepareMediaImage(Buffer.from(await file.arrayBuffer()), filename, contentType);
      file = new Blob([new Uint8Array(prepared.bytes)], { type: prepared.contentType });
      filename = prepared.filename;
    } catch {
      // 本地优化失败不构成上传限制，保留原始文件交给 WordPress 验证。
    }
  }
  // 将文件和元数据交给 SDK 一次提交，避免上传后再次写入和失败时误删附件。
  const { post, title, altText, caption, description } = input;
  const uploaded = await createWordPress(client).uploadMedia(file, filename, {
    post,
    title,
    altText,
    caption,
    description,
  });
  return nativeMedia(uploaded);
}
