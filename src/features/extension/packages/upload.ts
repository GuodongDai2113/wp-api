import { basename } from "node:path";
import type { WordPressClient } from "../../../core/index.js";
import { readLocalFileWithinLimit, escapeContentDispositionFilename } from "../../support/files/binary.js";
import { assertZipFilename, assertZipSignature } from "./zip.js";
import type { ChufanPluginInstallResult, ChufanThemeInstallResult, WordPressPackageType } from "./service.js";

/** ZIP 暂存附件返回的必要字段。 */
interface PackageMedia {
  /** 用于清理临时附件的 ID。 */
  id: number;
  /** Chufan 将读取的 ZIP 地址。 */
  source_url?: string;
}

/** 使用客户端应用密码安装或更新 ZIP；主题直接上传，插件经临时媒体地址安装后清理。 */
export async function uploadPackageFile(client: WordPressClient, file: string, kind: WordPressPackageType): Promise<ChufanPluginInstallResult | ChufanThemeInstallResult> {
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
      headers: { ...headers, "X-Chufan-Theme-Slug": slug }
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
    const packageUrl = new URL(media.source_url);
    if (packageUrl.protocol !== "https:" || packageUrl.username || packageUrl.password) {
      throw new Error("Chufan plugin package URL must use HTTPS without credentials.");
    }
    const path = "chufan/v1/plugins/update";
    return (await client.request<ChufanPluginInstallResult>({
      method: "POST",
      path,
      body: { plugin_name: slug, package_url: media.source_url }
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

/** 使用客户端应用密码，通过 Chufan 主题状态接口激活主题。 */
export async function activateTheme(client: WordPressClient, slug: string): Promise<unknown> {
  if (!/^[a-z0-9_-]+$/.test(slug)) throw new Error("Theme slug must contain only lowercase letters, digits, underscores, or hyphens.");
  const path = `chufan/v1/themes/${encodeURIComponent(slug)}/status`;
  return (await client.request({
    method: "POST",
    path,
    body: { status: "active" }
  })).data;
}
