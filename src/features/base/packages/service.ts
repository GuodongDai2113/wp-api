import { toPackageListResult, type ListResult } from "../../support/response.js";
import type { WordPressClient } from "../../../core/index.js";
import { assertPerPage, assertPositiveId } from "../../../mcp/support/validation.js";
/** 管理 WordPress 插件与主题。 */

/** MCP 软件包工具支持的软件包类型。 */
export type WordPressPackageType = "plugin" | "theme";

/** MCP 软件包列表工具支持的激活状态筛选值。 */
export type WordPressPackageStatus = "active" | "inactive";

/** 软件包列表工具的直接执行输入。 */
export interface PackageListInput {
  /** 要列出的 WordPress 软件包类型。 */
  packageType: WordPressPackageType;
  /** 可选的插件或主题激活状态筛选条件。 */
  status?: WordPressPackageStatus;
  /** 可选的插件搜索文本；主题列表会忽略此字段。 */
  search?: string;
  /** 列表页码，从 1 开始。 */
  page?: number;
  /** 每页软件包数量，范围 1 至 100。 */
  perPage?: number;
}

/** 单个软件包读取工具的直接执行输入。 */
export interface PackageGetInput {
  /** 要读取的 WordPress 软件包类型。 */
  packageType: WordPressPackageType;
  /** 插件文件标识或主题 stylesheet 标识。 */
  package: string;
}

/** 软件包激活或停用工具的直接执行输入。 */
export interface PackageStatusMutationInput {
  /** 要变更状态的 WordPress 软件包类型。 */
  packageType: WordPressPackageType;
  /** 插件文件标识或主题 stylesheet 标识。 */
  package: string;
}

/** 统一软件包查询工具输入；operation 决定列表或单条查询。 */
export type PackageQueryInput = PackageListInput & {
  /** list 返回已安装软件包列表，get 返回指定软件包。 */
  operation: "list" | "get";
  /** get 操作必填的插件文件标识或主题 stylesheet。 */
  package?: string;
};

/** WordPress 原生插件 REST 实体中本模块会使用的字段。 */
export interface PluginEntity {
  /** 插件主文件标识，例如 `akismet/akismet`。 */
  plugin: string;
  /** 插件当前激活状态。 */
  status: string;
  /** 插件显示名称。 */
  name: string;
  /** 插件版本。 */
  version: string;
  /** 插件描述。 */
  description: string;
  /** 插件主页地址。 */
  plugin_uri?: string;
  /** 插件作者。 */
  author?: string;
  /** 插件作者主页地址。 */
  author_uri?: string;
  /** 插件要求的最低 WordPress 版本。 */
  requires_wp?: string;
  /** 插件要求的最低 PHP 版本。 */
  requires_php?: string;
  /** 插件是否只能在多站点网络级启用。 */
  network_only?: boolean;
  /** 插件文本域。 */
  text_domain?: string;
}

/** WordPress 主题实体返回的已渲染名称对象。 */
export interface RenderedThemeName {
  /** WordPress 已渲染并可直接展示的主题名称。 */
  rendered?: string;
}

/** WordPress 原生主题 REST 实体中本模块会使用的字段。 */
export interface ThemeEntity {
  /** 主题目录对应的 stylesheet 标识。 */
  stylesheet: string;
  /** 主题显示名称。 */
  name?: RenderedThemeName | string;
  /** 主题版本。 */
  version?: string;
  /** 主题当前激活状态。 */
  status?: string;
  /** WordPress 或扩展接口返回的其他主题字段。 */
  [key: string]: unknown;
}

/** 校验软件包类型并返回可用于路由选择的窄化类型。 */
export function validatePackageType(packageType: unknown): WordPressPackageType {
  if (packageType !== "plugin" && packageType !== "theme") {
    throw new Error("packageType must be plugin or theme.");
  }
  return packageType;
}

/** 校验必填字符串，拒绝缺失值和仅包含空白字符的值。 */
export function validateRequiredString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required string field: ${fieldName}`);
  }
  return value;
}

/**
 * 校验插件文件标识或主题 stylesheet 标识只包含 WordPress slug 安全字符。
 * 该限制会阻止 `..` 和额外斜杠改变后续 REST API 路由。
 */
export function validatePackageIdentifier(
  packageType: WordPressPackageType,
  value: unknown
): string {
  const identifier = validateRequiredString(value, "package");
  const segments = identifier.split("/");
  const expectedSegmentCount = packageType === "plugin" ? [1, 2] : [1];
  const hasSafeSegments = expectedSegmentCount.includes(segments.length)
    && segments.every((segment) => (
      segment !== "."
      && segment !== ".."
      && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(segment)
    ));

  if (!hasSafeSegments) {
    throw new Error(
      packageType === "plugin"
        ? "Plugin package must be a safe plugin slug or directory/file identifier."
        : "Theme package must be a safe stylesheet slug."
    );
  }
  return identifier;
}

/** 根据软件包类型返回 WordPress 原生 REST 路由。 */
function packageRoute(packageType: WordPressPackageType): "plugins" | "themes" {
  return packageType === "plugin" ? "plugins" : "themes";
}

/** 直接列出 WordPress 插件或主题。 */
export async function listPackages(
  client: WordPressClient,
  input: PackageListInput
): Promise<ListResult<PluginEntity | ThemeEntity>> {
  const packageType = validatePackageType(input.packageType);
  const query: Record<string, string> = {};

  if (input.page !== undefined) {
    assertPositiveId(input.page, "Package page");
    query.page = String(input.page);
  }
  assertPerPage(input.perPage);
  if (input.perPage !== undefined) query.per_page = String(input.perPage);

  if (input.status !== undefined) {
    if (input.status !== "active" && input.status !== "inactive") {
      throw new Error("status must be active or inactive.");
    }
    query.status = input.status;
  }
  if (packageType === "plugin" && input.search !== undefined) {
    query.search = input.search;
  }

  return client.request<(PluginEntity | ThemeEntity)[]>({
    method: "GET",
    path: `wp/v2/${packageRoute(packageType)}`,
    query
  }).then(toPackageListResult);
}

/** 直接读取单个 WordPress 插件或主题。 */
export async function getPackage(
  client: WordPressClient,
  input: PackageGetInput
): Promise<PluginEntity | ThemeEntity> {
  const packageType = validatePackageType(input.packageType);
  const packageName = validatePackageIdentifier(packageType, input.package);
  const result = await client.request<PluginEntity | ThemeEntity>({
    method: "GET",
    path: `wp/v2/${packageRoute(packageType)}/${packageName}`
  });
  return result.data;
}

/** 根据 operation 统一执行插件或主题列表查询和单条读取。 */
export async function queryPackages(
  client: WordPressClient,
  input: PackageQueryInput
): Promise<unknown> {
  if (input.operation === "list") {
    if (input.package !== undefined) throw new TypeError("Package list does not accept package.");
    return listPackages(client, input);
  }
  if (input.operation === "get") {
    if (input.package === undefined) throw new TypeError("package is required for package get.");
    if (input.status !== undefined || input.search !== undefined || input.page !== undefined || input.perPage !== undefined) {
      throw new TypeError("Package get does not accept list filters or pagination.");
    }
    return getPackage(client, { packageType: input.packageType, package: input.package });
  }
  throw new TypeError("Package query operation must be list or get.");
}

/** 使用 WordPress 原生接口激活插件，本服务不提供主题切换。 */
export async function activatePackage(
  client: WordPressClient,
  input: PackageStatusMutationInput
): Promise<PluginEntity | unknown> {
  const packageType = validatePackageType(input.packageType);
  const packageName = validatePackageIdentifier(packageType, input.package);

  if (packageType === "theme") {
    throw new Error("Native package activation supports plugins only.");
  }

  const result = await client.request<PluginEntity>({
    path: `wp/v2/plugins/${packageName}`,
    method: "PUT",
    body: { status: "active" }
  });
  return result.data;
}

/** 使用 WordPress 原生插件接口停用插件，并明确拒绝不支持的主题停用。 */
export async function deactivatePackage(
  client: WordPressClient,
  input: PackageStatusMutationInput
): Promise<PluginEntity> {
  const packageType = validatePackageType(input.packageType);
  if (packageType === "theme") {
    throw new Error("Themes cannot be deactivated through wp_packages_deactivate.");
  }

  const packageName = validatePackageIdentifier(packageType, input.package);
  const result = await client.request<PluginEntity>({
    path: `wp/v2/plugins/${packageName}`,
    method: "PUT",
    body: { status: "inactive" }
  });
  return result.data;
}
