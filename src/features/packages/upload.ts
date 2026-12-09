import { basename } from "node:path";
import type { WordPressClient } from "../../core/index.js";
import { readLocalFileWithinLimit, escapeContentDispositionFilename } from "../support/files/binary.js";
import { buildChufanRequestHeaders } from "./signature.js";
import { assertZipFilename, assertZipSignature } from "./zip.js";
import type { ChufanPluginInstallResult, ChufanThemeInstallResult, WordPressPackageType } from "./service.js";

/** ZIP 暂存附件返回的必要字段。 */
interface PackageMedia {
  /** 用于清理临时附件的 ID。 */
  id: number;
  /** Chufan 将读取的 ZIP 地址。 */
  source_url?: string;
}

/** 校验 Chufan 密钥，确保在上传临时附件之前发现缺失配置。 */
function requireSecret(secret: string): void {
  if (!secret.trim()) throw new Error("Chufan password is required for plugin and theme operations.");
}

/** 安装本地 ZIP：主题直接发送签名字节，插件经临时媒体地址安装并始终尝试清理。 */
export async function uploadPackageFile(client: WordPressClient, file: string, kind: WordPressPackageType, secret: string): Promise<ChufanPluginInstallResult | ChufanThemeInstallResult> {
  requireSecret(secret);
  assertZipFilename(file, kind);
  const bytes = await readLocalFileWithinLimit(file, 100 * 1024 * 1024, "Package");
  assertZipSignature(bytes, kind);
  const filename = basename(file);
  const slug = filename.replace(/\.zip$/i, "");
  if (!/^[a-z0-9_-]+$/.test(slug)) throw new Error("Package ZIP filename must match its plugin or theme directory slug.");
  const headers = {
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename="${escapeContentDispositionFilename(filename)}"`
  };
  if (kind === "theme") {
    const path = "chufan/v1/themes/install";
    return (await client.request<ChufanThemeInstallResult>({
    method: "POST",
    path,
    body: bytes,
    bodyFormat: "raw",
    headers: { ...headers, "X-Chufan-Theme-Slug": slug, ...buildChufanRequestHeaders("POST", path, bytes, secret) }
  })).data;
  }
  const media = (await client.request<PackageMedia>({
    method: "POST",
    path: "wp/v2/media",
    body: bytes,
    bodyFormat: "raw",
    headers
  })).data;
  if (!Number.isSafeInteger(media?.id) || media.id <= 0) throw new Error("ZIP upload returned no attachment ID; an attachment may already exist.");
  try {
    if (!media.source_url) throw new Error("ZIP upload did not return a source URL.");
    const path = "chufan/v1/plugins/update";
    const body = JSON.stringify({ plugin_name: slug, package_url: media.source_url });
    return (await client.request<ChufanPluginInstallResult>({
    method: "POST",
    path,
    body,
    bodyFormat: "raw",
    headers: { "Content-Type": "application/json", ...buildChufanRequestHeaders("POST", path, body, secret) }
  })).data;
  } finally {
    try {
      await client.request({
    method: "DELETE",
    path: `wp/v2/media/${media.id}`,
    query: { force: true }
  });
    } catch {
      // 清理失败不能掩盖安装结果，也不能触发重复安装。
    }
  }
}

/** 通过 Chufan 签名 JSON 请求激活主题；签名字节与发送字节严格一致。 */
export async function activateTheme(client: WordPressClient, slug: string, secret: string): Promise<unknown> {
  requireSecret(secret);
  const path = `chufan/v1/themes/${encodeURIComponent(slug)}/status`;
  const body = JSON.stringify({ status: "active" });
  return (await client.request({
    method: "POST",
    path,
    body,
    bodyFormat: "raw",
    headers: { "Content-Type": "application/json", ...buildChufanRequestHeaders("POST", path, body, secret) }
  })).data;
}
