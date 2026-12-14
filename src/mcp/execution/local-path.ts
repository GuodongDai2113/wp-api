import { tools } from "../registry/index.js";
import type { WpApiToolName } from "../registry/index.js";
import type { WpApiToolInput, WpApiToolContext } from "../types.js";
import { validateMediaBatchImport, type MediaBatchImportInput } from "../../features/base/media/service.js";
import { mkdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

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
  const pathFromRoot = relative(normalizePathForComparison(rootPath), normalizePathForComparison(targetPath));
  return (
    pathFromRoot === "" || (pathFromRoot !== ".." && !pathFromRoot.startsWith(`..${sep}`) && !isAbsolute(pathFromRoot))
  );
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
    ...(trustedResultDirectory ? [trustedResultDirectory] : []),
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
  allowedRoots: AllowedLocalRoot[],
): void {
  const isAllowed = allowedRoots.some(
    (root) =>
      isPathWithinRoot(root.resolvedPath, validatedPath.resolvedPath) &&
      isPathWithinRoot(root.realPath, validatedPath.realPath),
  );
  if (isAllowed) {
    return;
  }

  const allowedRootList = allowedRoots.map((root) => root.resolvedPath).join(", ");
  throw new Error(
    `MCP local path '${fieldName}' is outside the allowed local roots: ${validatedPath.resolvedPath}. ` +
      `Allowed roots: ${allowedRootList}`,
  );
}

/** 解析并校验必须已经存在的 MCP 本地输入路径，同时阻止符号链接越过允许根目录。 */
async function validateExistingLocalPath(
  fieldName: string,
  inputPath: string,
  allowedRoots: AllowedLocalRoot[],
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
        realPath: resolve(existingRealPath, ...missingSegments),
      };
    } catch (error) {
      const errorCode = (error as NodeJS.ErrnoException).code;
      if (errorCode !== "ENOENT") {
        throw new Error(`MCP local output path cannot be resolved: ${resolvedPath}`, { cause: error });
      }

      const parentPath = dirname(currentPath);
      if (parentPath === currentPath) {
        throw new Error(`MCP local output path has no resolvable existing parent: ${resolvedPath}`, { cause: error });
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
  allowedRoots: AllowedLocalRoot[],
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

/** 在 MCP 执行前校验所有可能读写本地文件的参数，并返回使用真实路径的安全输入副本。 */
export async function validateToolLocalPaths(
  toolName: WpApiToolName,
  input: WpApiToolInput,
  context: WpApiToolContext,
): Promise<WpApiToolInput> {
  const policy = tools.get(toolName)?.localPath;
  const validatedInput = { ...input };
  const pathFields: Array<"contentFile" | "metaFile" | "filePath" | "file" | "jsonFile"> = [];

  if (
    (toolName === "wp_resource_create" || toolName === "wp_resource_update") &&
    typeof input.data === "object" &&
    input.data !== null &&
    !Array.isArray(input.data)
  ) {
    const resourceData = { ...(input.data as Record<string, unknown>) };
    const allowedRoots = await resolveAllowedLocalRoots(context);
    for (const pathField of ["contentFile", "metaFile"] as const) {
      if (resourceData[pathField] !== undefined) {
        const inputPath = readRequiredString(resourceData, pathField);
        resourceData[pathField] = (
          await validateExistingLocalPath(`data.${pathField}`, inputPath, allowedRoots)
        ).realPath;
      }
    }
    validatedInput.data = resourceData;
    return validatedInput;
  } else if (
    (policy === "jsonFile" ||
      [
        "wp_resource_create",
        "wp_resource_update",
        "wp_resource_delete",
        "wp_menu_create",
        "wp_menu_update",
        "wp_menu_delete",
      ].includes(toolName)) &&
    input.jsonFile !== undefined
  ) {
    pathFields.push("jsonFile");
  } else if (policy === "file") {
    pathFields.push("file");
  } else if (toolName === "wp_media_upload") {
    if (input.items !== undefined) {
      if (["filePath", "post", "title", "altText", "caption", "description"].some((key) => input[key] !== undefined)) {
        throw new Error(
          "Provide either single-file fields or items, not both. Put each file's metadata inside its items entry.",
        );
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
    (policy === "listOutput" || toolName === "wp_resource_query") &&
    input.operation === "list" &&
    input.outputFile !== undefined
  ) {
    const allowedRoots = await resolveAllowedLocalRoots(context);
    const outputFile = readRequiredString(input, "outputFile");
    const validatedOutput = await validateLocalOutputPath("outputFile", outputFile, allowedRoots);
    validatedInput.outputFile = validatedOutput.realPath;
  }

  return validatedInput;
}
