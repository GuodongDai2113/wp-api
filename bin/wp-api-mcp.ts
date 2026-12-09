#!/usr/bin/env node
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { startStdioServer } from "../src/mcp/server.js";

/** 校验可选整数参数，拒绝超出范围的运行参数。 */
function integer(value: string | undefined, minimum: number): number | undefined {
  if (value === undefined) return undefined;
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < minimum) throw new Error(`数值参数必须为不小于 ${minimum} 的整数。`);
  return result;
}

try {
  const { values } = parseArgs({ options: {
    /** 文件操作使用的项目目录。 */
    cwd: { type: "string" },
    /** 账号目录，默认使用系统用户目录。 */
    "account-directory": { type: "string" },
    /** 额外允许访问的目录，可重复传入。 */
    "allowed-root": { type: "string", multiple: true },
    /** 逗号分隔的工具组，空字符串只启用基础工具。 */
    "tool-groups": { type: "string" },
    /** 元数据缓存有效期，单位毫秒。 */
    "metadata-ttl-ms": { type: "string" },
    /** 最大 Elementor 文件字节数。 */
    "max-elementor-bytes": { type: "string" },
    /** 请求超时时间，单位毫秒。 */
    "request-timeout-ms": { type: "string" },
    /** 读取请求重试次数。 */
    "retry-attempts": { type: "string" },
    /** 重试延迟，单位毫秒。 */
    "retry-delay-ms": { type: "string" },
    /** 输出脱敏工具调用统计。 */
    diagnostics: { type: "boolean" },
    /** 显示使用说明。 */
    help: { type: "boolean" }
  } });
  if (values.help) {
    process.stdout.write("wp-api [--cwd PATH] [--account-directory PATH] [--allowed-root PATH] [--tool-groups GROUPS] [--metadata-ttl-ms N] [--max-elementor-bytes N] [--request-timeout-ms N] [--retry-attempts N] [--retry-delay-ms N] [--diagnostics]\n");
  } else {
    const accountDirectory = values["account-directory"] ? resolve(values["account-directory"]) : undefined;
    const allowedLocalRoots = values["allowed-root"]?.map((path) => resolve(path));
    if (values.cwd) process.chdir(resolve(values.cwd));
    await startStdioServer({
      accountDirectory, allowedLocalRoots,
      diagnostics: values.diagnostics,
      toolGroups: values["tool-groups"]?.split(",").map((value) => value.trim()).filter(Boolean),
      metadataTtlMs: integer(values["metadata-ttl-ms"], 0),
      maxElementorDataBytes: integer(values["max-elementor-bytes"], 1),
      environment: {
        // 内部通信选项不从系统环境变量或文件读取。
        WP_API_REQUEST_TIMEOUT_MS: integer(values["request-timeout-ms"], 1)?.toString(),
        WP_API_RETRY_ATTEMPTS: integer(values["retry-attempts"], 0)?.toString(),
        WP_API_RETRY_DELAY_MS: integer(values["retry-delay-ms"], 0)?.toString()
      }
    });
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
