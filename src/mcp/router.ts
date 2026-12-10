import { withExtensionScope } from "../features/support/extension-scope.js";
import "../features/extension/index.js";
import { installPackage, type PackageFileMutationInput } from "../features/extension/packages/service.js";
import { isToolEnabled, validateExtensions } from "./extensions.js";
import { getQueryOverviewFields } from "./support/query-projection.js";
import { findQueryText, queryFindSchema } from "./support/query-find.js";
import { querySettings, updateSettings, type SettingsUpdateInput } from "../features/base/settings/service.js";
import { resolveProjection } from "./support/projection.js";
import { createDiagnosticFetch } from "./diagnostic-fetch.js";
import { mkdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { WordPressClient } from "../core/index.js";
import {
  queryStoredClients,
  type StoredClientQueryInput,
  type WordPressClientContext,
  type WordPressClientInput
} from "../core/index.js";
import {
  queryLinks,
  replaceLinks,
  type LinkQueryInput,
  type LinkReplaceInput
} from "../features/base/links/service.js";
import {
  uploadMedia, batchImportMedia, validateMediaBatchImport, queryMedia, updateMediaItems, deleteMediaItems,
  type MediaBatchImportInput, type MediaUploadInput, type MediaQueryInput,
  type MediaUpdateToolInput, type MediaDeleteToolInput
} from "../features/base/media/service.js";
import {
  createResources,
  deleteResources,
  queryResource,
  updateResources,
  type ResourceCreateToolInput,
  type ResourceDeleteToolInput,
  type ResourceQueryToolInput,
  type ResourceUpdateToolInput
} from "../features/base/resources/service.js";
import {
  queryResourceSeo,
  updateResourceSeo,
  type ResourceSeoQueryInput,
  type ResourceSeoUpdateInput
} from "../features/extension/seo/service.js";
import {
  executeElementorTool,
  type ElementorToolName
} from "../features/extension/elementor/service.js";
import {
  activatePackage,
  deactivatePackage,
  queryPackages,
  type PackageQueryInput,
  type PackageStatusMutationInput
} from "../features/base/packages/service.js";
import {
  queryInquiries,
  type InquiryQueryInput
} from "../features/extension/inquiries/service.js";
import {
  getApiRoute,
  normalizeRestApiDomain,
  type ApiRouteInput
} from "../features/base/router/service.js";
import { queryWpSchema, type SchemaQueryInput } from "../features/base/schema/service.js";
import {
  createMenus,
  deleteMenus,
  queryMenus,
  updateMenus,
  type MenuCreateToolInput,
  type MenuDeleteToolInput,
  type MenuQueryInput,
  type MenuUpdateToolInput
} from "../features/base/menus/service.js";

/** wp-api MCP 服务支持的全部工具名称。 */
export const WP_API_TOOL_NAMES = [
  "wp_client_query",
  "wp_schema_query",
  "wp_route_query",
  "wp_resource_query",
  "wp_resource_create",
  "wp_resource_update",
  "wp_resource_delete",
  "wp_menu_query",
  "wp_menu_create",
  "wp_menu_update",
  "wp_menu_delete",
  "wp_seo_query",
  "wp_settings_query",
  "wp_settings_update",
  "wp_seo_update",
  "wp_link_query",
  "wp_link_replace",
  "wp_media_query",
  "wp_media_upload",
  "wp_media_update",
  "wp_media_delete",
  "wp_elementor_create",
  "wp_elementor_pull",
  "wp_elementor_kit_query",
  "wp_elementor_cache_refresh",
  "wp_elementor_settings",
  "wp_elementor_push",
  "wp_packages_query",
  "wp_packages_install",
  "wp_packages_activate",
  "wp_packages_deactivate",
  "wp_inquiry_query"
] as const;

/** wp-api MCP 服务支持的工具名称联合类型。 */
export type WpApiToolName = typeof WP_API_TOOL_NAMES[number];

/** MCP 工具收到的原始 JSON 对象。 */
export type WpApiToolInput = Record<string, unknown>;

/** 可注入的 WordPress 连接解析函数签名，包含客户端与业务上下文。 */
export type ResolveWordPressClientImpl = (
  input: WordPressClientInput,
  context?: WordPressClientContext
) => Promise<WordPressClient>;

/** 执行 MCP 工具时允许注入的运行上下文。 */
export interface WpApiToolContext extends WordPressClientContext {
  /** 是否向标准错误输出脱敏的工具调用统计。 */
  diagnostics?: boolean;
  /** 启用的拓展列表；省略启用全部拓展，空数组关闭拓展，base 工具始终启用。 */
  extensions?: string[];
  /** 在默认工作目录之外，额外允许 MCP 工具读取或写入的本地目录。 */
  allowedLocalRoots?: string[];
  /** 通用结果文件保存目录；Elementor 使用独立的项目交换目录。 */
  resultDirectory?: string;
  /** Elementor JSON 文件的最大字节数；默认 10 MiB。 */
  maxElementorDataBytes?: number;
  /** 覆盖 WordPress 连接解析函数，主要用于不访问真实配置与网络的测试。 */
  resolveClientImpl?: ResolveWordPressClientImpl;
}

/** 一个允许 MCP 访问的本地根目录及其消除符号链接后的真实位置。 */
interface AllowedLocalRoot {
  /** 调用 path.resolve 后用于校验用户输入路径的绝对目录。 */
  resolvedPath: string;
  /** 调用 fs.realpath 后用于阻止符号链接逃逸的真实目录。 */
  realPath: string;
}

/** 已校验本地路径的词法绝对位置和消除符号链接后的真实位置。 */
interface ValidatedLocalPath {
  /** 调用 path.resolve 后得到的词法绝对路径。 */
  resolvedPath: string;
  /** 消除已有路径段中的符号链接后得到的真实绝对路径。 */
  realPath: string;
}

/** 将路径转换为适合当前平台比较的形式，Windows 上忽略盘符和路径大小写。 */
function normalizePathForComparison(filePath: string): string {
  return process.platform === "win32" ? filePath.toLowerCase() : filePath;
}

/** 判断目标路径是否等于指定根目录，或严格位于该根目录之下。 */
function isPathWithinRoot(rootPath: string, targetPath: string): boolean {
  const pathFromRoot = relative(
    normalizePathForComparison(rootPath),
    normalizePathForComparison(targetPath)
  );
  return pathFromRoot === ""
    || (pathFromRoot !== ".." && !pathFromRoot.startsWith(`..${sep}`) && !isAbsolute(pathFromRoot));
}

/** 解析默认工作目录和显式扩展目录，确保每个允许根目录都真实存在且为目录。 */
async function resolveAllowedLocalRoots(context: WpApiToolContext): Promise<AllowedLocalRoot[]> {
  const trustedResultDirectory = context.resultDirectory ? resolve(context.resultDirectory) : undefined;
  if (trustedResultDirectory) {
    await mkdir(trustedResultDirectory, { recursive: true });
  }
  const configuredRoots = [
    process.cwd(),
    ...(context.allowedLocalRoots ?? []),
    ...(trustedResultDirectory ? [trustedResultDirectory] : [])
  ];
  const roots: AllowedLocalRoot[] = [];

  for (const configuredRoot of configuredRoots) {
    if (typeof configuredRoot !== "string" || configuredRoot.length === 0) {
      throw new Error("MCP allowedLocalRoots entries must be non-empty directory paths.");
    }

    const resolvedPath = resolve(configuredRoot);
    let realPath: string;
    try {
      realPath = await realpath(resolvedPath);
    } catch {
      throw new Error(`MCP allowed local root does not exist or cannot be resolved: ${resolvedPath}`);
    }

    const rootStats = await stat(realPath).catch(() => undefined);
    if (!rootStats?.isDirectory()) {
      throw new Error(`MCP allowed local root is not a directory: ${resolvedPath}`);
    }
    roots.push({ resolvedPath, realPath });
  }
  return roots;
}

/** 校验路径的词法位置和真实位置属于同一个允许根目录。 */
function assertPathWithinAllowedRoots(
  fieldName: string,
  validatedPath: ValidatedLocalPath,
  allowedRoots: AllowedLocalRoot[]
): void {
  const isAllowed = allowedRoots.some((root) => (
    isPathWithinRoot(root.resolvedPath, validatedPath.resolvedPath)
    && isPathWithinRoot(root.realPath, validatedPath.realPath)
  ));
  if (isAllowed) {
    return;
  }

  const allowedRootList = allowedRoots.map((root) => root.resolvedPath).join(", ");
  throw new Error(
    `MCP local path '${fieldName}' is outside the allowed local roots: ${validatedPath.resolvedPath}. `
    + `Allowed roots: ${allowedRootList}`
  );
}

/** 解析并校验必须已经存在的 MCP 本地输入路径，同时阻止符号链接越过允许根目录。 */
async function validateExistingLocalPath(
  fieldName: string,
  inputPath: string,
  allowedRoots: AllowedLocalRoot[]
): Promise<ValidatedLocalPath> {
  const resolvedPath = resolve(inputPath);
  let realPath: string;
  try {
    realPath = await realpath(resolvedPath);
  } catch {
    throw new Error(`MCP local path '${fieldName}' does not exist or cannot be resolved: ${resolvedPath}`);
  }

  const validatedPath = { resolvedPath, realPath };
  assertPathWithinAllowedRoots(fieldName, validatedPath, allowedRoots);
  return validatedPath;
}

/** 找到可能尚不存在的输出路径最近的现存祖先，并据此重建消除符号链接后的目标位置。 */
async function resolvePotentialOutputPath(outputPath: string): Promise<ValidatedLocalPath> {
  const resolvedPath = resolve(outputPath);
  let currentPath = resolvedPath;
  const missingSegments: string[] = [];

  while (true) {
    try {
      const existingRealPath = await realpath(currentPath);
      return {
        resolvedPath,
        realPath: resolve(existingRealPath, ...missingSegments)
      };
    } catch (error) {
      const errorCode = (error as NodeJS.ErrnoException).code;
      if (errorCode !== "ENOENT") {
        throw new Error(`MCP local output path cannot be resolved: ${resolvedPath}`);
      }

      const parentPath = dirname(currentPath);
      if (parentPath === currentPath) {
        throw new Error(`MCP local output path has no resolvable existing parent: ${resolvedPath}`);
      }
      missingSegments.unshift(basename(currentPath));
      currentPath = parentPath;
    }
  }
}

/** 校验允许尚不存在的 MCP 输出路径，并阻止任意现存父目录通过符号链接逃逸。 */
async function validateLocalOutputPath(
  fieldName: string,
  outputPath: string,
  allowedRoots: AllowedLocalRoot[]
): Promise<ValidatedLocalPath> {
  const validatedPath = await resolvePotentialOutputPath(outputPath);
  assertPathWithinAllowedRoots(fieldName, validatedPath, allowedRoots);
  return validatedPath;
}

/** 读取必填非空字符串字段，缺失或类型错误时抛出明确错误。 */
function readRequiredString(input: WpApiToolInput, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required string field: ${key}`);
  }
  return value;
}

/** 读取可选字符串字段，并拒绝其他 JSON 类型。 */
function readOptionalString(input: WpApiToolInput, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`Expected string field: ${key}`);
  }
  return value;
}

/** 在 MCP 执行前校验所有可能读写本地文件的参数，并返回使用真实路径的安全输入副本。 */
async function validateToolLocalPaths(
  toolName: WpApiToolName,
  input: WpApiToolInput,
  context: WpApiToolContext
): Promise<WpApiToolInput> {
  const validatedInput = { ...input };
  const pathFields: Array<"contentFile" | "metaFile" | "filePath" | "file" | "jsonFile"> = [];

  if ((toolName === "wp_resource_create" || toolName === "wp_resource_update")
    && typeof input.data === "object" && input.data !== null && !Array.isArray(input.data)) {
    const resourceData = { ...input.data as Record<string, unknown> };
    const allowedRoots = await resolveAllowedLocalRoots(context);
    for (const pathField of ["contentFile", "metaFile"] as const) {
      if (resourceData[pathField] !== undefined) {
        const inputPath = readRequiredString(resourceData, pathField);
        resourceData[pathField] = (await validateExistingLocalPath(`data.${pathField}`, inputPath, allowedRoots)).realPath;
      }
    }
    validatedInput.data = resourceData;
    return validatedInput;
  } else if (["wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_seo_update", "wp_menu_create", "wp_menu_update", "wp_menu_delete"].includes(toolName) && input.jsonFile !== undefined) {
    pathFields.push("jsonFile");
  } else if (toolName === "wp_packages_install") {
    pathFields.push("file");
  } else if (toolName === "wp_media_upload") {
    if (input.items !== undefined) {
      if (["filePath", "post", "title", "altText", "caption", "description"].some((key) => input[key] !== undefined)) {
        throw new Error("Provide either single-file fields or items, not both. Put each file's metadata inside its items entry.");
      }
      const batch = input as unknown as MediaBatchImportInput;
      validateMediaBatchImport(batch);
      const allowedRoots = await resolveAllowedLocalRoots(context);
      const items = [];
      for (const [index, item] of batch.items.entries()) {
        const path = await validateExistingLocalPath(`items[${index}].filePath`, item.filePath, allowedRoots);
        items.push({ ...item, filePath: path.realPath });
      }
      validatedInput.items = items;
      return validatedInput;
    }
    pathFields.push("filePath");

  }

  if (pathFields.length > 0) {
    const allowedRoots = await resolveAllowedLocalRoots(context);
    for (const pathField of pathFields) {
      const inputPath = readRequiredString(input, pathField);
      validatedInput[pathField] = (await validateExistingLocalPath(pathField, inputPath, allowedRoots)).realPath;
    }
    return validatedInput;
  }

  if (
    ((toolName === "wp_seo_query" && input.operation === "list")
      || (toolName === "wp_resource_query" && input.operation === "list"))
    && input.outputFile !== undefined
  ) {
    const allowedRoots = await resolveAllowedLocalRoots(context);
    const outputFile = readRequiredString(input, "outputFile");
    const validatedOutput = await validateLocalOutputPath("outputFile", outputFile, allowedRoots);
    validatedInput.outputFile = validatedOutput.realPath;
  }

  return validatedInput;
}

/** 判断任意字符串是否是当前服务注册的 MCP 工具名称。 */
function isWpApiToolName(toolName: string): toolName is WpApiToolName {
  return (WP_API_TOOL_NAMES as readonly string[]).includes(toolName);
}

/** 判断工具名称是否属于 Elementor 领域。 */
function isElementorToolName(toolName: WpApiToolName): toolName is ElementorToolName {
  return toolName.startsWith("wp_elementor_");
}

/** 从工具输入中读取远端 WordPress client 选择字段。 */
function readConnectionInput(input: WpApiToolInput): WordPressClientInput {
  return {
    client: readOptionalString(input, "client"),
    siteUrl: readOptionalString(input, "siteUrl")
  };
}

/** 使用已经解析的 WordPressClient 直接执行远端 MCP 领域操作。 */
async function executeRemoteTool(
  toolName: WpApiToolName,
  input: WpApiToolInput,
  client: WordPressClient,
  context: WpApiToolContext
): Promise<unknown> {
  if (isElementorToolName(toolName)) {
    return executeElementorTool(toolName, client, input, {
      siteUrl: client.siteUrl,
      maxDataBytes: context.maxElementorDataBytes
    });
  }

  switch (toolName) {
    case "wp_resource_query":
      return queryResource(client, input as unknown as ResourceQueryToolInput);
    case "wp_resource_create":
      return createResources(client, input as unknown as ResourceCreateToolInput);
    case "wp_resource_update":
      return updateResources(client, input as unknown as ResourceUpdateToolInput);
    case "wp_resource_delete":
      return deleteResources(client, input as unknown as ResourceDeleteToolInput);
    case "wp_menu_query":
      return queryMenus(client, input as unknown as MenuQueryInput);
    case "wp_menu_create":
      return createMenus(client, input as unknown as MenuCreateToolInput);
    case "wp_menu_update":
      return updateMenus(client, input as unknown as MenuUpdateToolInput);
    case "wp_menu_delete":
      return deleteMenus(client, input as unknown as MenuDeleteToolInput);
    case "wp_seo_query":
      return queryResourceSeo(client, input as unknown as ResourceSeoQueryInput);
    case "wp_settings_query":
      return querySettings(client);
    case "wp_settings_update":
      return updateSettings(client, input as unknown as SettingsUpdateInput);
    case "wp_seo_update":
      return updateResourceSeo(client, input as unknown as ResourceSeoUpdateInput);
    case "wp_link_query":
      return queryLinks(client, input as unknown as LinkQueryInput);
    case "wp_link_replace":
      return replaceLinks(client, input as unknown as LinkReplaceInput);
    case "wp_media_query":
      return queryMedia(client, input as unknown as MediaQueryInput);
    case "wp_media_upload":
      return input.items === undefined
        ? uploadMedia(client, input as unknown as MediaUploadInput)
        : batchImportMedia(client, input as unknown as MediaBatchImportInput);
    case "wp_media_update":
      return updateMediaItems(client, input as unknown as MediaUpdateToolInput);
    case "wp_media_delete":
      return deleteMediaItems(client, input as unknown as MediaDeleteToolInput);
    case "wp_packages_query":
      return queryPackages(client, input as unknown as PackageQueryInput);
    case "wp_packages_install":
      return installPackage(client, input as unknown as PackageFileMutationInput);
    case "wp_packages_activate":
      return activatePackage(client, input as unknown as PackageStatusMutationInput);
    case "wp_packages_deactivate":
      return deactivatePackage(client, input as unknown as PackageStatusMutationInput);
    case "wp_inquiry_query":
      return queryInquiries(client, input as unknown as InquiryQueryInput);
    default:
      throw new Error(`Tool does not perform a remote WordPress operation: ${toolName}`);
  }
}

/** 执行一个纯 MCP 工具，并直接返回领域 handler 的结构化结果。 */
async function executeScopedTool(
  toolName: WpApiToolName,
  input: WpApiToolInput = {},
  context: WpApiToolContext = {}
): Promise<unknown> {
  validateExtensions(context.extensions);
  if (!isToolEnabled(toolName, context.extensions)) {
    throw new Error(`Extension tool is disabled: ${toolName}`);
  }
  if (input.find !== undefined) {
    if (!isWpApiToolName(toolName) || !toolName.endsWith("_query") || input.operation === "count" || input.exportOnly === true) {
      throw new TypeError("find requires a query tool with an inline, non-count result.");
    }
    const find = queryFindSchema.parse(input.find);
    const { find: ignored, ...readInput } = input;
    // 查找前读取完整业务响应，避免概览省略正文；显式 fields 和远端分页仍然有效。
    const data = await executeWpApiTool(toolName, { ...readInput, detail: "full" }, context);
    return findQueryText(data, find);
  }
  if (!isWpApiToolName(toolName)) {
    throw new Error(`Unknown MCP tool: ${String(toolName)}`);
  }

  if (input.detail !== undefined && !["overview", "full", "summary"].includes(String(input.detail))) {
    throw new TypeError("detail must be overview or full.");
  }
  if (input.fields !== undefined) {
    if (!["wp_resource_query", "wp_media_query"].includes(toolName)
      || !["get", "list"].includes(String(input.operation)) || input.exportOnly === true) {
      throw new TypeError("fields requires resource/media get or list with an inline result.");
    }
    resolveProjection({ fields: input.fields as string[] }, [], "full");
  }
  // 兼容领域服务原有的 summary 名称；无详情参数的工具在交付层生成概览。
  const { detail, ...domainInput } = input;
  const overviewFields = getQueryOverviewFields(toolName, input);
  if (overviewFields) domainInput.fields = overviewFields;
  const projectionTools = ["wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_media_upload", "wp_inquiry_query"];
  if (toolName === "wp_route_query") domainInput.detail = detail;
  else if (projectionTools.includes(toolName) && input.jsonFile === undefined) domainInput.detail = detail === "full" ? "full" : "summary";
  if (toolName === "wp_schema_query") domainInput.detail = detail;
  const validatedInput = await validateToolLocalPaths(toolName, domainInput, context);
  switch (toolName) {
    case "wp_client_query":
      return queryStoredClients(validatedInput as unknown as StoredClientQueryInput, context);
    case "wp_schema_query":
      return queryWpSchema(validatedInput as SchemaQueryInput);
    case "wp_route_query": {
      if (validatedInput.siteUrl !== undefined || validatedInput.refresh !== undefined) {
        throw new TypeError("wp_route_query does not accept siteUrl or refresh; metadata is always fetched live.");
      }
      if (validatedInput.client !== undefined) {
        if (validatedInput.domain !== undefined) throw new TypeError("Provide either domain or client, not both.");
        if (typeof validatedInput.client !== "string" || !validatedInput.client.trim()) throw new TypeError("client must be a non-blank saved client name.");
        const resolver = context.resolveClientImpl ?? WordPressClient.fromSaved;
        const client = await resolver({ client: validatedInput.client }, { ...context, fetchImpl: createDiagnosticFetch(context.fetchImpl) });
        return getApiRoute(client, validatedInput as ApiRouteInput);
      }
      const domain = normalizeRestApiDomain(validatedInput.domain);
      const publicClient = new WordPressClient({
        baseUrl: `https://${domain}`,
        communication: context.communication,
        fetchImplementation: createDiagnosticFetch(context.fetchImpl)
      });
      return getApiRoute(publicClient, validatedInput as unknown as ApiRouteInput);
    }
    default: {
      const resolver = context.resolveClientImpl ?? WordPressClient.fromSaved;
      const client = await resolver(readConnectionInput(validatedInput), { ...context, fetchImpl: createDiagnosticFetch(context.fetchImpl) });
      return executeRemoteTool(toolName, validatedInput, client, context);
    }
  }
}

/** 在当前拓展启用范围内执行工具，隔离并发服务的资源与模式 Hook。 */
export function executeWpApiTool(toolName: WpApiToolName, input: WpApiToolInput = {}, context: WpApiToolContext = {}): Promise<unknown> {
  validateExtensions(context.extensions);
  const extensions = context.extensions === undefined ? undefined : [...context.extensions];
  return withExtensionScope(extensions, name => isToolEnabled(name, extensions), () => executeScopedTool(toolName, input, { ...context, extensions }));
}
