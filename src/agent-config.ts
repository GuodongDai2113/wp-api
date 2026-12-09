import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { resolveProjectRoot } from "./config/project.js";

/** 支持的客户端名称；旧版 OpenCode 使用独立适配器，避免猜测版本。 */
export const AGENTS = ["workbuddy", "opencode", "opencode-v1", "codex", "cursor", "claude"] as const;
/** 客户端配置操作参数。 */
export interface AgentConfigOptions {
  /** 安装、移除或只读查看。 */
  action: "install" | "remove" | "list";
  /** 要操作的客户端。 */
  agent: typeof AGENTS[number];
  /** 工作项目的绝对或相对目录。 */
  cwd: string;
  /** 写入用户级或项目级配置。 */
  scope: "user" | "project";
  /** 自定义配置文件路径，优先于默认位置。 */
  config?: string;
  /** MCP 服务标识，不影响其他服务。 */
  name: string;
  /** 仅预览，不写入文件。 */
  dryRun?: boolean;
  /** 允许替换已有同名服务。 */
  replace?: boolean;
  /** 可选账号目录，需与配置页面使用同一目录。 */
  accountDirectory?: string;
}

/** 确认值为配置对象，拒绝错误的数据形状。 */
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 定位客户端配置文件；不扫描或读取无关的用户凭据文件。 */
export function configPath(options: AgentConfigOptions): string {
  if (options.config) return resolve(options.config);
  const base = options.scope === "project" ? resolve(options.cwd) : homedir();
  switch (options.agent) {
    case "codex": return join(options.scope === "user" && process.env.CODEX_HOME ? process.env.CODEX_HOME : join(base, ".codex"), "config.toml");
    case "workbuddy": return join(base, ".workbuddy", "mcp.json");
    case "cursor": return join(base, ".cursor", "mcp.json");
    case "claude":
      if (options.scope === "user") throw new Error("Claude Code supports project scope here; use --scope project or --config explicitly.");
      return join(base, ".mcp.json");
    default: {
      const directory = options.scope === "project" ? base : join(process.env.XDG_CONFIG_HOME || join(base, ".config"), "opencode");
      const json = join(directory, "opencode.json");
      const jsonc = join(directory, "opencode.jsonc");
      if (existsSync(json) && existsSync(jsonc)) throw new Error("Both OpenCode config files exist; select one with --config.");
      return existsSync(json) ? json : jsonc;
    }
  }
}

/** 解析配置并校验语法；不把原文件内容或凭据写入错误消息。 */
function readDocument(text: string, toml: boolean): Record<string, unknown> {
  try {
    const errors: ParseError[] = [];
    const data: unknown = toml ? parseToml(text) : parse(text, errors, { allowTrailingComma: true });
    if (errors.length || !record(data)) throw new Error();
    return data;
  } catch {
    throw new Error("Invalid configuration syntax or root object; file was not changed.");
  }
}

/** 生成不依赖 PATH、shell 或客户端 cwd 支持的本机启动命令。 */
function launchEntry(options: AgentConfigOptions): Record<string, unknown> {
  const project = resolve(options.cwd);
  if (!statSync(project).isDirectory()) throw new Error("Project path must be a directory.");
  const launcher = join(resolveProjectRoot(), "build", "bin", "wp-api-launch.js");
  if (!existsSync(launcher)) throw new Error("Missing build output. Install the release package or run npm run build.");
  const args = [launcher, "--cwd", project, ...(options.accountDirectory ? ["--account-directory", resolve(options.accountDirectory)] : [])];
  if (options.agent.startsWith("opencode")) return {
    /** OpenCode 将可执行文件和参数放在同一个数组中。 */
    type: "local", command: [process.execPath, ...args]
  };
  return { command: process.execPath, args };
}

/** 查看或更新单个 MCP 条目，校验配置、检测并发变化并保存原始备份。 */
export function configureAgent(options: AgentConfigOptions): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(options.name) || ["__proto__", "constructor", "prototype"].includes(options.name)) throw new Error("Invalid server name.");
  const file = configPath(options);
  const exists = existsSync(file);
  const original = exists ? readFileSync(file, "utf8") : undefined;
  const toml = options.agent === "codex";
  const source = (original ?? (toml ? "" : "{}\n")).replace(/^\uFEFF/, "");
  const document = readDocument(source, toml);
  const legacyOpenCode = options.agent === "opencode" && record(document.mcp) && !Object.hasOwn(document.mcp, "servers")
    && Object.values(document.mcp).some((value) => record(value) && ["local", "remote"].includes(String(value.type)));
  const path = toml ? ["mcp_servers"] : options.agent === "opencode" && !legacyOpenCode ? ["mcp", "servers"] : options.agent.startsWith("opencode") ? ["mcp"] : ["mcpServers"];
  let container = document;
  for (const key of path) {
    if (container[key] === undefined) container[key] = {};
    if (!record(container[key])) throw new Error("MCP configuration must be an object; file was not changed.");
    container = container[key] as Record<string, unknown>;
  }
  const present = Object.hasOwn(container, options.name);
  if (options.action === "list") return { file, exists, servers: Object.keys(container), installed: present };
  if (options.action === "remove" && !present) return { file, changed: false };
  const entry = options.action === "install" ? launchEntry(options) : undefined;
  if (present && entry && JSON.stringify(container[options.name]) === JSON.stringify(entry)) return { file, changed: false };
  if (present && entry && !options.replace) throw new Error("A different entry with this name exists. Use --replace to replace it, or --name to choose another name.");
  if (entry) container[options.name] = entry;
  else delete container[options.name];
  const updated = toml ? stringifyToml(document as Parameters<typeof stringifyToml>[0]) : applyEdits(source, modify(source, [...path, options.name], entry, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
  readDocument(updated, toml);
  if (options.dryRun) return { file, changed: true, dryRun: true, name: options.name, entry: entry ?? null };
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const backup = exists ? `${file}.${randomUUID()}.bak` : undefined;
  try {
    writeFileSync(temporary, updated, { flag: "wx", mode: exists ? statSync(file).mode & 0o777 : 0o600 });
    if ((existsSync(file) ? readFileSync(file, "utf8") : undefined) !== original) throw new Error("Configuration changed concurrently; retry after reviewing it.");
    if (backup) writeFileSync(backup, original!, { flag: "wx", mode: 0o600 });
    renameSync(temporary, file);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
  return { file, changed: true, backup };
}
