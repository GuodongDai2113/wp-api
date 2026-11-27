import { loadEnvironmentConfig } from "../config/environment.js";
import { createDiagnosticFetch } from "../features/support/diagnostic-fetch.js";
import { getResultStore, type ResultReadInput } from "../features/results/storage/store.js";
import { getMetadataCache } from "../features/rest-api/cache/metadata-cache.js";
import { mkdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { createPackageArchive } from "../features/packages/archive.js";
import { WordPressClient } from "../core/index.js";
import {
  queryStoredClients,
  resolveWordPressConnection,
  type ResolvedWordPressConnection,
  type StoredClientQueryInput,
  type WordPressConnectionContext,
  type WordPressConnectionInput
} from "../features/connections/registry.js";
import {
  queryLinks,
  replaceLinks,
  type LinkQueryInput,
  type LinkReplaceInput
} from "../features/content/service.js";
import {
  uploadMedia, updateMediaAlt, listMedia, getMedia, updateMedia, deleteMedia,
  batchImportMedia, validateMediaBatchImport, type MediaBatchImportInput,
  listMediaCategories, getMediaCategory, createMediaCategory, updateMediaCategory, deleteMediaCategory,
  type MediaCategoryListInput, type MediaCategoryGetInput, type MediaCategoryCreateInput,
  type MediaCategoryUpdateInput, type MediaCategoryDeleteInput,
  type MediaUploadInput, type MediaAltUpdateInput, type MediaListInput,
  type MediaGetInput, type MediaUpdateInput, type MediaDeleteInput
} from "../features/media/service.js";
import {
  createResources,
  deleteResources,
  queryResource,
  updateResources,
  type ResourceCreateToolInput,
  type ResourceDeleteToolInput,
  type ResourceQueryToolInput,
  type ResourceUpdateToolInput
} from "../features/resources/service.js";
import {
  queryResourceSeo,
  updateResourceSeo,
  type ResourceSeoQueryInput,
  type ResourceSeoUpdateInput
} from "../features/seo/service.js";
import {
  executeElementorTool,
  type ElementorToolName
} from "../features/elementor/service.js";
import {
  activatePackage,
  deactivatePackage,
  getPackage,
  installPackage,
  listPackages,
  updatePackage,
  type PackageFileMutationInput,
  type PackageGetInput,
  type PackageListInput,
  type PackageStatusMutationInput
} from "../features/packages/service.js";
import {
  getInquiry,
  listInquiries,
  type InquiryGetInput,
  type InquiryListInput
} from "../features/inquiries/service.js";
import {
  getApiRoute,
  normalizeRestApiDomain,
  type ApiRouteInput
} from "../features/rest-api/service.js";
import { getWpStructure, type StructureGetInput } from "../features/structure-catalog/service.js";
import {
  createMenus,
  deleteMenus,
  queryMenus,
  updateMenus,
  type MenuCreateToolInput,
  type MenuDeleteToolInput,
  type MenuQueryInput,
  type MenuUpdateToolInput
} from "../features/menus/service.js";

/** wp-api MCP 服务支持的全部工具名称。 */
export const WP_API_TOOL_NAMES = [
  "wp_result_read",
  "wp_client_query",
  "wp_structure_get",
  "wp_api_route",
  "wp_resource_query",
  "wp_resource_create",
  "wp_resource_update",
  "wp_resource_delete",
  "wp_menu_query",
  "wp_menu_create",
  "wp_menu_update",
  "wp_menu_delete",
  "wp_seo_query",
  "wp_seo_update",
  "wp_seo_link_query",
  "wp_seo_link_replace",
  "wp_media_upload",
  "wp_media_batch_import",
  "wp_media_category_list",
  "wp_media_category_get",
  "wp_media_category_create",
  "wp_media_category_update",
  "wp_media_category_delete",
  "wp_media_list",
  "wp_media_get",
  "wp_media_update",
  "wp_media_delete",
  "wp_media_alt_update",
  "wp_elementor_pull",
  "wp_elementor_inspect",
  "wp_elementor_edit",
  "wp_elementor_push",
  "wp_package_list",
  "wp_package_get",
  "wp_package_install",
  "wp_package_update",
  "wp_package_activate",
  "wp_package_deactivate",
  "wp_package_pack_theme",
  "wp_package_pack_plugin",
  "wp_inquiry_list",
  "wp_inquiry_get"
] as const;

/** wp-api MCP 服务支持的工具名称联合类型。 */
export type WpApiToolName = typeof WP_API_TOOL_NAMES[number];

/** MCP 工具收到的原始 JSON 对象。 */
export type WpApiToolInput = Record<string, unknown>;

/** 可注入的 WordPress 连接解析函数签名，包含客户端与业务上下文。 */
export type ResolveWordPressConnectionImpl = (
  input: WordPressConnectionInput,
  context?: WordPressConnectionContext
) => Promise<ResolvedWordPressConnection>;

/** 执行 MCP 工具时允许注入的运行上下文。 */
export interface WpApiToolContext extends WordPressConnectionContext {
  /** 公共 REST 元数据缓存有效期，默认 30 秒，0 关闭；不用于认证读取或写入校验。 */
  metadataTtlMs?: number;
  /** 启动时启用的领域组；省略保留全部，空数组仅保留基础工具。 */
  toolGroups?: string[];
  /** 结果输出方式，默认兼容现状；structured 需先验证宿主可见性，text 使用单份紧凑文本。 */
  outputMode?: "legacy" | "structured" | "text";
  /** 通用结果有效期毫秒数，默认一小时，惰性清理。 */
  resultTtlMs?: number;
  /** 专用目录内版本化托管结果的总容量字节数，默认 128 MiB，跨会话共享。 */
  resultMaxBytes?: number;
  /** 在默认工作目录之外，额外允许 MCP 工具读取或写入的本地目录。 */
  allowedLocalRoots?: string[];
  /** 超过内联阈值的 MCP 结果保存目录；默认使用当前工作目录下的 .wp-api-results。 */
  resultDirectory?: string;
  /** Elementor data 的最大紧凑 JSON 字节数；默认 100 MiB。 */
  maxElementorDataBytes?: number;
  /** 覆盖 WordPress 连接解析函数，主要用于不访问真实配置与网络的测试。 */
  resolveConnectionImpl?: ResolveWordPressConnectionImpl;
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
  const pathFields: Array<"contentFile" | "metaFile" | "filePath" | "file" | "dataFile" | "operationsFile" | "jsonFile"> = [];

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
  } else if (toolName === "wp_media_batch_import") {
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
  } else if (toolName === "wp_media_upload") {
    pathFields.push("filePath");
  } else if (toolName === "wp_package_install" || toolName === "wp_package_update") {
    pathFields.push("file");
  } else if (
    toolName === "wp_elementor_inspect"
    || toolName === "wp_elementor_edit"
    || toolName === "wp_elementor_push"
  ) {
    pathFields.push("dataFile");
    if (toolName === "wp_elementor_edit" && input.operationsFile !== undefined) {
      pathFields.push("operationsFile");
    }
  }

  if (pathFields.length > 0) {
    const allowedRoots = await resolveAllowedLocalRoots(context);
    for (const pathField of pathFields) {
      const inputPath = readRequiredString(input, pathField);
      validatedInput[pathField] = (await validateExistingLocalPath(pathField, inputPath, allowedRoots)).realPath;
    }
    return validatedInput;
  }

  if (toolName === "wp_package_pack_theme" || toolName === "wp_package_pack_plugin") {
    const allowedRoots = await resolveAllowedLocalRoots(context);
    const folderPath = readRequiredString(input, "folderPath");
    const validatedFolder = await validateExistingLocalPath("folderPath", folderPath, allowedRoots);
    const requestedOutputPath = readOptionalString(input, "outputPath")
      ?? resolve(dirname(validatedFolder.resolvedPath), `${basename(validatedFolder.resolvedPath)}.zip`);
    const validatedOutput = await validateLocalOutputPath("outputPath", requestedOutputPath, allowedRoots);
    validatedInput.folderPath = validatedFolder.realPath;
    validatedInput.outputPath = validatedOutput.realPath;
  } else if (
    ((toolName === "wp_seo_query" && input.operation === "list")
      || (toolName === "wp_resource_query" && input.operation === "list")
      || toolName === "wp_elementor_pull")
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
function readConnectionInput(input: WpApiToolInput): WordPressConnectionInput {
  return {
    client: readOptionalString(input, "client"),
    siteUrl: readOptionalString(input, "siteUrl")
  };
}

/** 使用已经解析的 WordPressClient 直接执行远端 MCP 领域操作。 */
async function executeRemoteTool(
  toolName: WpApiToolName,
  input: WpApiToolInput,
  connection: ResolvedWordPressConnection,
  context: WpApiToolContext
): Promise<unknown> {
  const { client } = connection;
  if (isElementorToolName(toolName)) {
    return executeElementorTool(toolName, client, input, {
      siteUrl: connection.siteUrl,
      resultDirectory: context.resultDirectory,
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
    case "wp_seo_update":
      return updateResourceSeo(client, input as unknown as ResourceSeoUpdateInput);
    case "wp_seo_link_query":
      return queryLinks(client, input as unknown as LinkQueryInput);
    case "wp_seo_link_replace":
      return replaceLinks(client, input as unknown as LinkReplaceInput);
    case "wp_media_upload":
      return uploadMedia(client, input as unknown as MediaUploadInput);
    case "wp_media_batch_import":
      return batchImportMedia(client, input as unknown as MediaBatchImportInput);
    case "wp_media_category_list":
      return listMediaCategories(client, input as unknown as MediaCategoryListInput);
    case "wp_media_category_get":
      return getMediaCategory(client, input as unknown as MediaCategoryGetInput);
    case "wp_media_category_create":
      return createMediaCategory(client, input as unknown as MediaCategoryCreateInput);
    case "wp_media_category_update":
      return updateMediaCategory(client, input as unknown as MediaCategoryUpdateInput);
    case "wp_media_category_delete":
      return deleteMediaCategory(client, input as unknown as MediaCategoryDeleteInput);
    case "wp_media_list":
      return listMedia(client, input as unknown as MediaListInput);
    case "wp_media_get":
      return getMedia(client, input as unknown as MediaGetInput);
    case "wp_media_update":
      return updateMedia(client, input as unknown as MediaUpdateInput);
    case "wp_media_delete":
      return deleteMedia(client, input as unknown as MediaDeleteInput);
    case "wp_media_alt_update":
      return updateMediaAlt(client, input as unknown as MediaAltUpdateInput);
    case "wp_package_list":
      return listPackages(client, input as unknown as PackageListInput);
    case "wp_package_get":
      return getPackage(client, input as unknown as PackageGetInput);
    case "wp_package_install":
      return installPackage(client, input as unknown as PackageFileMutationInput, connection.chufanPassword);
    case "wp_package_update":
      return updatePackage(client, input as unknown as PackageFileMutationInput, connection.chufanPassword);
    case "wp_package_activate":
      return activatePackage(client, input as unknown as PackageStatusMutationInput, connection.chufanPassword);
    case "wp_package_deactivate":
      return deactivatePackage(client, input as unknown as PackageStatusMutationInput);
    case "wp_inquiry_list":
      return listInquiries(client, input as unknown as InquiryListInput);
    case "wp_inquiry_get":
      return getInquiry(client, input as unknown as InquiryGetInput);
    default:
      throw new Error(`Tool does not perform a remote WordPress operation: ${toolName}`);
  }
}

/** 执行一个纯 MCP 工具，并直接返回领域 handler 的结构化结果。 */
export async function executeWpApiTool(
  toolName: WpApiToolName,
  input: WpApiToolInput = {},
  context: WpApiToolContext = {}
): Promise<unknown> {
  if (!isWpApiToolName(toolName)) {
    throw new Error(`Unknown MCP tool: ${String(toolName)}`);
  }

  const validatedInput = await validateToolLocalPaths(toolName, input, context);
  switch (toolName) {
    case "wp_client_query":
      return queryStoredClients(validatedInput as unknown as StoredClientQueryInput, context);
    case "wp_result_read":
      return getResultStore(context).read(validatedInput as unknown as ResultReadInput);
    case "wp_structure_get":
      return getWpStructure(validatedInput as StructureGetInput);
    case "wp_api_route": {
      if (validatedInput.client !== undefined || validatedInput.siteUrl !== undefined) {
        throw new Error("wp_api_route does not accept client or siteUrl. Provide domain only.");
      }
      const domain = normalizeRestApiDomain(validatedInput.domain);
      const { debug, ...communication } = loadEnvironmentConfig();
      const publicClient = new WordPressClient({
        baseUrl: `https://${domain}`,
        communication,
        fetchImplementation: createDiagnosticFetch(context.fetchImpl, debug ? context.logger ?? console : undefined)
      });
      return getApiRoute(publicClient, validatedInput as unknown as ApiRouteInput, getMetadataCache(context));
    }
    case "wp_elementor_inspect":
    case "wp_elementor_edit":
      return executeElementorTool(toolName, undefined, validatedInput, {
        resultDirectory: context.resultDirectory,
        maxDataBytes: context.maxElementorDataBytes
      });
    case "wp_package_pack_theme":
    case "wp_package_pack_plugin":
      return createPackageArchive(
        toolName === "wp_package_pack_theme" ? "theme" : "plugin",
        readRequiredString(validatedInput, "folderPath"),
        readOptionalString(validatedInput, "outputPath")
      );
    default: {
      const resolver = context.resolveConnectionImpl ?? resolveWordPressConnection;
      const connection = await resolver(readConnectionInput(validatedInput), context);
      return executeRemoteTool(toolName, validatedInput, connection, context);
    }
  }
}
