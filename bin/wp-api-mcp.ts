#!/usr/bin/env node
import { loadProjectEnvironment } from "../src/config/project.js";
import { delimiter } from "node:path";
import { startStdioServer } from "../src/mcp/server.js";

/** 当前进程使用的统一项目环境配置。 */
const environment = loadProjectEnvironment();

/** 从平台路径分隔符格式的环境变量中读取额外允许访问的 MCP 本地根目录。 */
function readAllowedLocalRootsFromEnvironment(): string[] | undefined {
  const configuredRoots = environment.WP_API_ALLOWED_LOCAL_ROOTS;
  if (!configuredRoots) {
    return undefined;
  }

  const roots = configuredRoots
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
  return roots.length > 0 ? roots : undefined;
}

/** 从环境变量读取 Elementor data 正整数最大字节数。 */
function readMaxElementorDataBytesFromEnvironment(): number | undefined {
  const configuredBytes = environment.WP_API_MAX_ELEMENTOR_DATA_BYTES?.trim();
  if (!configuredBytes) {
    return undefined;
  }
  const bytes = Number(configuredBytes);
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new Error("WP_API_MAX_ELEMENTOR_DATA_BYTES must be a positive safe integer.");
  }
  return bytes;
}

try {
  await startStdioServer({
    environment,
    // 公共结构缓存默认 30 秒；0 可禁用，写入约束变化后使用 refresh 刷新。
    metadataTtlMs: environment.WP_API_METADATA_TTL_MS === undefined ? undefined : Number(environment.WP_API_METADATA_TTL_MS),
    // 空字符串表示仅启用基础工具；未配置仍启用全部领域。
    toolGroups: environment.WP_API_TOOL_GROUPS === undefined ? undefined : environment.WP_API_TOOL_GROUPS.split(",").map((group) => group.trim()).filter(Boolean),
    // 实际值在注册前校验；默认不改变当前宿主输出模式。
    outputMode: environment.WP_API_OUTPUT_MODE as "legacy" | "structured" | "text" | undefined,
    // 具体正整数限制由结果存储统一校验，不接受零值禁用容量保护。
    resultTtlMs: environment.WP_API_RESULT_TTL_MS ? Number(environment.WP_API_RESULT_TTL_MS) : undefined,
    resultMaxBytes: environment.WP_API_RESULT_MAX_BYTES ? Number(environment.WP_API_RESULT_MAX_BYTES) : undefined,
    allowedLocalRoots: readAllowedLocalRootsFromEnvironment(),
    resultDirectory: environment.WP_API_RESULT_DIR?.trim() || undefined,
    maxElementorDataBytes: readMaxElementorDataBytesFromEnvironment()
  });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
