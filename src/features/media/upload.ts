import { basename, extname } from "node:path";
import type { WordPressClient } from "../../core/index.js";
import { readLocalFileWithinLimit, escapeContentDispositionFilename } from "../support/files/binary.js";
import { prepareMediaImage } from "./image.js";
import type { MediaUploadInput, MediaUploadPayload } from "./service.js";

/** 允许上传的位图扩展名及 MIME 类型。 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif", ".gif": "image/gif", ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"
};

/** 上传有界本地位图并设置元数据；失败时尝试清理附件并报告已创建 ID，禁止自动重放。 */
export async function uploadMediaFile(client: WordPressClient, input: MediaUploadInput): Promise<MediaUploadPayload> {
  const contentType = CONTENT_TYPES[extname(input.filePath).toLowerCase()];
  if (!contentType) throw new Error("Media file must use a supported bitmap extension: avif, gif, jpeg, jpg, png, webp.");
  const bytes = await readLocalFileWithinLimit(input.filePath, 50 * 1024 * 1024, "Media file");
  const prepared = await prepareMediaImage(bytes, basename(input.filePath), contentType);
  const uploaded = await client.request<MediaUploadPayload>({
    method: "POST",
    path: "wp/v2/media",
    body: prepared.bytes,
    bodyFormat: "raw",
    query: input.post === undefined ? undefined : { post: input.post },
    headers: {
      "Content-Type": prepared.contentType,
      "Content-Disposition": `attachment; filename="${escapeContentDispositionFilename(prepared.filename)}"`
    }
  });
  const id = uploaded.data?.id;
  if (!Number.isSafeInteger(id) || (id ?? 0) <= 0) {
    throw new Error("Media upload returned no valid attachment ID. Verify the media library before retrying.");
  }
  const body = Object.fromEntries(Object.entries({
    title: input.title, alt_text: input.altText, caption: input.caption,
    description: input.description, media_category: input.categories
  }).filter(([, value]) => value !== undefined && value !== ""));
  if (Object.keys(body).length === 0) return uploaded.data;
  try {
    const updated = (await client.request<MediaUploadPayload>({
    method: "POST",
    path: `wp/v2/media/${id}`,
    body
  })).data;
    if (input.categories !== undefined) {
      const assigned = updated.media_category;
      if (!Array.isArray(assigned) || assigned.length !== input.categories.length || input.categories.some((category) => !assigned.includes(category))) {
        throw new Error("Media categories were not assigned as requested. Check Jelly Editor and category IDs.");
      }
    }
    return updated;
  } catch (error) {
    let cleaned = false;
    try {
      const result = await client.request<{ /** 是否已永久删除附件。 */ deleted?: boolean }>({
    method: "DELETE",
    path: `wp/v2/media/${id}`,
    query: { force: true }
  });
      cleaned = result.data?.deleted === true;
    } catch {
      // 保留元数据失败为主错误，同时明确清理结果未知。
    }
    throw new Error(`Media ${id} was uploaded but metadata failed; ${cleaned ? "attachment deleted" : "cleanup unconfirmed, verify the media library before retrying"}.`, { cause: error });
  }
}
