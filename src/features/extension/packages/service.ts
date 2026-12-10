import type { WordPressClient } from "../../../core/index.js";
import { toPackageListResult } from "../../support/response.js";
import { uploadPackageFile, activateTheme } from "./upload.js";
import { validatePackageType, validateRequiredString, validatePackageIdentifier, type WordPressPackageType, type PackageStatusMutationInput, type PluginEntity } from "../../base/packages/service.js";
export type { WordPressPackageType } from "../../base/packages/service.js";

/** 软件包安装或更新工具的直接执行输入。 */
export interface PackageFileMutationInput {
  /** 要安装或更新的 WordPress 软件包类型。 */
  packageType: WordPressPackageType;
  /** MCP 服务进程已经完成边界校验的本地 ZIP 绝对路径。 */
  file: string;
}

/** Chufan 插件安装或更新接口的结构化响应。 */
export interface ChufanPluginInstallResult {
  /** 操作是否成功。 */
  success: boolean;
  /** 实际执行的动作，例如 installed 或 updated。 */
  action: string;
  /** 插件显示名称。 */
  plugin_name: string;
  /** 插件主文件标识。 */
  plugin_file: string;
  /** 操作前插件是否已经存在。 */
  plugin_exists_before: boolean;
  /** 操作前插件是否处于激活状态。 */
  was_active: boolean;
  /** 操作后插件是否处于激活状态。 */
  is_active: boolean;
  /** Chufan 返回的人类可读消息。 */
  message: string;
}

/** Chufan 主题安装或更新接口的结构化响应。 */
export interface ChufanThemeInstallResult {
  /** 操作是否成功。 */
  success: boolean;
  /** 实际执行的动作，例如 installed 或 updated。 */
  action: string;
  /** 主题显示名称。 */
  theme_name: string;
  /** 主题目录 slug。 */
  theme_slug: string;
  /** 主题版本。 */
  theme_version: string;
  /** 安装或更新前主题是否已经存在。 */
  theme_exists_before: boolean;
  /** 操作前主题是否处于激活状态。 */
  was_active: boolean;
  /** 操作后主题是否处于激活状态。 */
  is_active: boolean;
  /** Chufan 返回的安装或更新说明。 */
  message: string;
}

/** Chufan 前置检查读取的插件实体最小字段集合。 */
interface ChufanPluginCandidate {
  /** WordPress 插件主文件标识。 */
  plugin?: string;
  /** 插件当前激活状态。 */
  status?: string;
}

/** 按 WordPress 原生 REST 插件标识判断 Chufan 是否激活，不接受目录别名或 PHP 文件路径。 */
export function hasActiveChufan(items: readonly unknown[]): boolean {
  return items.some((item) => {
    if (typeof item !== "object" || item === null) {
      return false;
    }

    const plugin = item as ChufanPluginCandidate;
    return plugin.status === "active"
      && plugin.plugin === "chufan/chufan";
  });
}

/**
 * 在调用 Chufan 自定义接口前确认 Chufan 插件已经激活。
 * 逐页查询激活插件并在找到 Chufan 后立即停止，避免把全部插件聚合进内存。
 */
export async function assertChufanIsActive(client: WordPressClient): Promise<void> {
  let page = 1;
  while (true) {
    const result = await client.request<ChufanPluginCandidate[]>({
      method: "GET",
      path: "wp/v2/plugins",
      query: {
        status: "active",
        page,
        per_page: 100,
        _fields: "plugin,status"
      }
    }).then(toPackageListResult);
    if (hasActiveChufan(result.items)) {
      return;
    }
    if (page >= result.pagination.totalPages) {
      break;
    }
    page += 1;
  }
  throw new Error(
    "Chufan is not installed and active on the target site. "
    + "This operation requires Chufan, so no install, update, or theme activation was attempted."
  );
}

/** 执行本地 ZIP 软件包安装或更新共用的 Chufan 调用流程。 */
async function mutatePackageFromFile(
  client: WordPressClient,
  input: PackageFileMutationInput
): Promise<ChufanPluginInstallResult | ChufanThemeInstallResult> {
  const packageType = validatePackageType(input.packageType);
  const file = validateRequiredString(input.file, "file");
  await assertChufanIsActive(client);

  return uploadPackageFile(client, file, packageType);
}

/** 从本地 ZIP 安装插件或主题，并在变更前校验 Chufan。 */
export async function installPackage(
  client: WordPressClient,
  input: PackageFileMutationInput
): Promise<ChufanPluginInstallResult | ChufanThemeInstallResult> {
  return mutatePackageFromFile(client, input);
}

/** 从本地 ZIP 更新插件或主题，并在变更前校验 Chufan。 */
export async function updatePackage(
  client: WordPressClient,
  input: PackageFileMutationInput
): Promise<ChufanPluginInstallResult | ChufanThemeInstallResult> {
  return mutatePackageFromFile(client, input);
}

/**
 * 激活插件或主题。
 * 插件使用 WordPress 原生接口；主题使用 Chufan，并在切换前执行 Chufan 插件检查。
 */
export async function activatePackage(
  client: WordPressClient,
  input: PackageStatusMutationInput
): Promise<PluginEntity | unknown> {
  const packageType = validatePackageType(input.packageType);
  const packageName = validatePackageIdentifier(packageType, input.package);

  if (packageType === "theme") {
    await assertChufanIsActive(client);
    return activateTheme(client, packageName);
  }

  const result = await client.request<PluginEntity>({
    path: `wp/v2/plugins/${packageName}`,
    method: "PUT",
    body: { status: "active" }
  });
  return result.data;
}
