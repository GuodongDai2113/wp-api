import { createWordPress, type ListResult, type PluginInfo, type ThemeInfo } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { assertPerPage, assertPositiveId } from "../../support/validation.js";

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

/** 插件和主题实体的字段定义由 SDK 维护。 */
export type PluginEntity = PluginInfo;
/** 主题实体采用 SDK 的原生定义。 */
export type ThemeEntity = ThemeInfo;
/** 主题名称的原始和渲染文本。 */
export type RenderedThemeName = NonNullable<ThemeInfo["name"]>;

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
export function validatePackageIdentifier(packageType: WordPressPackageType, value: unknown): string {
  const identifier = validateRequiredString(value, "package");
  const segments = identifier.split("/");
  const expectedSegmentCount = packageType === "plugin" ? [1, 2] : [1];
  const hasSafeSegments =
    expectedSegmentCount.includes(segments.length) &&
    segments.every((segment) => segment !== "." && segment !== ".." && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(segment));

  if (!hasSafeSegments) {
    throw new Error(
      packageType === "plugin"
        ? "Plugin package must be a safe plugin slug or directory/file identifier."
        : "Theme package must be a safe stylesheet slug.",
    );
  }
  return identifier;
}

/** SDK 返回完整的筛选结果，服务按工具指定的分页窗口截取当前页。 */
export async function listPackages(
  client: WordPressClient,
  input: PackageListInput,
): Promise<ListResult<PluginEntity | ThemeEntity>> {
  const packageType = validatePackageType(input.packageType);
  const { page = 1, perPage, status, search } = input;
  assertPositiveId(page, "Package page");
  assertPerPage(perPage);
  if (status !== undefined && status !== "active" && status !== "inactive")
    throw new TypeError("status must be active or inactive.");
  const wp = createWordPress(client);
  const matches = packageType === "plugin" ? await wp.getPlugins({ search, status }) : await wp.getThemes(status);
  const total = matches.length;
  const size = perPage ?? Math.max(total, 1);
  const start = (page - 1) * size;
  return {
    /** 只交付请求窗口中的软件包。 */ items: matches.slice(start, start + size),
    /** 按筛选后的完整集合计算分页信息。 */ pagination: { total, totalPages: Math.ceil(total / size) },
  };
}

/** 由 SDK 校验并编码软件包标识，保留工具对主题目录层级的限制。 */
export async function getPackage(client: WordPressClient, input: PackageGetInput): Promise<PluginEntity | ThemeEntity> {
  const packageType = validatePackageType(input.packageType);
  const name = validatePackageIdentifier(packageType, input.package);
  const wp = createWordPress(client);
  return packageType === "plugin" ? wp.getPlugin(name) : wp.getTheme(name);
}

/** 根据 operation 统一执行插件或主题列表查询和单条读取。 */
export async function queryPackages(client: WordPressClient, input: PackageQueryInput): Promise<unknown> {
  if (input.operation === "list") {
    if (input.package !== undefined) throw new TypeError("Package list does not accept package.");
    return listPackages(client, input);
  }
  if (input.operation === "get") {
    if (input.package === undefined) throw new TypeError("package is required for package get.");
    if (
      input.status !== undefined ||
      input.search !== undefined ||
      input.page !== undefined ||
      input.perPage !== undefined
    ) {
      throw new TypeError("Package get does not accept list filters or pagination.");
    }
    return getPackage(client, { packageType: input.packageType, package: input.package });
  }
  throw new TypeError("Package query operation must be list or get.");
}
