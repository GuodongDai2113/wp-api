#!/usr/bin/env node
import { documentLimitOption } from "#edition";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { readProjectPackageVersion } from "../src/project.js";

/** 校验可选整数参数，拒绝超出范围的运行参数。 */
function integer(value: string | undefined, minimum: number): number | undefined {
  if (value === undefined) return undefined;
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < minimum) throw new Error(`Expected an integer of at least ${minimum}.`);
  return result;
}

try {
  const { values } = parseArgs({
    options: {
      /** 文件操作使用的项目目录。 */
      cwd: { type: "string" },
      /** 账号目录，默认使用系统用户目录。 */
      "account-directory": { type: "string" },
      /** 额外允许访问的目录，可重复传入。 */
      "allowed-root": { type: "string", multiple: true },
      /** 私有命令行只启用明确指定的拓展。 */
      extensions: { type: "string" },
      ...(documentLimitOption ? { [documentLimitOption]: { type: "string" as const } } : {}),
      /** 请求超时时间，单位毫秒。 */
      "request-timeout-ms": { type: "string" },
      /** 读取请求重试次数。 */
      "retry-attempts": { type: "string" },
      /** 重试延迟，单位毫秒。 */
      "retry-delay-ms": { type: "string" },
      /** 输出脱敏工具调用统计。 */
      diagnostics: { type: "boolean" },
      /** 显示使用说明。 */
      help: { type: "boolean" },
      /** 输出当前安装包的版本号并退出。 */
      version: { type: "boolean" },
    },
  });
  if (values.version) {
    process.stdout.write(`${readProjectPackageVersion()}\n`);
  } else if (values.help) {
    process.stdout.write(
      "wp-api --version\nwp-api [--cwd PATH] [--account-directory PATH] [--allowed-root PATH]" +
        (documentLimitOption ? ` [--extensions NAMES] [--${documentLimitOption} N]` : "") +
        " [--request-timeout-ms N] [--retry-attempts N] [--retry-delay-ms N] [--diagnostics]\n",
    );
  } else {
    const { startStdioServer } = await import("../src/mcp/server.js");
    const accountDirectory = values["account-directory"] ? resolve(values["account-directory"]) : undefined;
    const allowedLocalRoots = values["allowed-root"]?.map((path) => resolve(path));
    if (values.cwd) process.chdir(resolve(values.cwd));
    await startStdioServer({
      accountDirectory,
      allowedLocalRoots,
      diagnostics: values.diagnostics,
      extensions:
        values["extensions"]
          ?.split(",")
          .map((value) => value.trim())
          .filter(Boolean) ?? [],
      maxDocumentBytes: documentLimitOption
        ? integer(Reflect.get(values, documentLimitOption) as string | undefined, 1)
        : undefined,
      // 仅传入显式数值覆盖项，缺省值由 core 的基础常量统一提供。
      communication: Object.fromEntries(
        Object.entries({
          requestTimeoutMs: integer(values["request-timeout-ms"], 1),
          retryAttempts: integer(values["retry-attempts"], 0),
          retryDelayMs: integer(values["retry-delay-ms"], 0),
        }).filter(([, value]) => value !== undefined),
      ),
    });
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
