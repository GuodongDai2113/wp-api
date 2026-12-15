import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";

/** 支持的客户端名称。 */
export const AGENTS = ["workbuddy", "opencode", "codex", "cursor", "claude"] as const;
/** 支持的单个客户端名称。 */
type Agent = (typeof AGENTS)[number];
/** 两个安装器分别指定自己的全局命令。 */
type Command = "wp-api" | "wp-api-pro";

/** 确认值为配置对象，拒绝错误的数据形状。 */
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 只定位当前用户的配置文件，不读取项目目录。 */
function configPath(agent: Agent): string {
  const home = homedir();
  switch (agent) {
    case "codex":
      return join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml");
    case "workbuddy":
    case "cursor":
      return join(home, "." + agent, "mcp.json");
    case "claude":
      return process.env.CLAUDE_CONFIG_DIR
        ? join(process.env.CLAUDE_CONFIG_DIR, ".claude.json")
        : join(home, ".claude.json");
    case "opencode": {
      const directory = join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "opencode");
      const json = join(directory, "opencode.json");
      const jsonc = join(directory, "opencode.jsonc");
      return existsSync(jsonc) || !existsSync(json) ? jsonc : json;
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

/** 在用户配置中切换或移除共享的 wp-api 条目，保留环境变量等客户端设置。 */
function configureAgent(agent: Agent, command: Command, remove: boolean) {
  const file = configPath(agent);
  const exists = existsSync(file);
  const original = exists ? readFileSync(file, "utf8") : undefined;
  const toml = agent === "codex";
  const source = (original ?? (toml ? "" : "{}\n")).replace(/^\uFEFF/, "");
  const document = readDocument(source, toml);
  const section = toml ? "mcp_servers" : agent === "opencode" ? "mcp" : "mcpServers";
  const container = document[section] === undefined ? {} : document[section];
  if (!record(container)) throw new Error("MCP configuration must be an object; file was not changed.");
  const name = "wp-api";
  const current = container[name];
  const path: (string | number)[] = [section, name];
  let value: unknown;
  if (current === undefined) {
    if (remove) return { file, changed: false };
    if (command === "wp-api-pro") throw new Error(`No wp-api entry found. Run wp-api-agent ${agent} first.`);
    // 仅基础版可以新建服务，OpenCode 使用本地命令数组。
    value =
      agent === "opencode"
        ? {
            /** 使用本地进程提供 MCP 服务。 */
            type: "local",
            /** 通过客户端的 PATH 启动基础版。 */
            command: [command],
            /** 新增服务默认启用。 */
            enabled: true,
            /** 工具调用超时时间，单位为毫秒。 */
            timeout: 300000,
          }
        : { command };
    document[section] = container;
    container[name] = value;
  } else {
    // 只管理当前客户端格式下的两个直接命令，避免覆盖同名的其他服务。
    const launch = record(current) ? current.command : undefined;
    const executable = agent === "opencode" && Array.isArray(launch) ? launch[0] : launch;
    if (
      !record(current) ||
      current.url ||
      (current.type && current.type !== (agent === "opencode" ? "local" : "stdio")) ||
      (agent === "opencode" && !Array.isArray(launch)) ||
      (executable !== "wp-api" && executable !== "wp-api-pro")
    ) {
      throw new Error("An unrelated wp-api entry exists; file was not changed.");
    }
    if (remove) {
      delete container[name];
    } else {
      if (executable === command) return { file, changed: false };
      // 切换时只替换可执行命令，保留参数、其他设置和 JSONC 注释。
      path.push("command");
      if (Array.isArray(launch)) path.push(0);
      else current.command = command;
      value = command;
    }
  }
  const updated = toml
    ? stringifyToml(document as Parameters<typeof stringifyToml>[0])
    : applyEdits(source, modify(source, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
  readDocument(updated, toml);
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const backup = exists ? `${file}.${randomUUID()}.bak` : undefined;
  try {
    writeFileSync(temporary, updated, { flag: "wx", mode: exists ? statSync(file).mode & 0o777 : 0o600 });
    if ((existsSync(file) ? readFileSync(file, "utf8") : undefined) !== original)
      throw new Error("Configuration changed concurrently; retry after reviewing it.");
    if (backup) writeFileSync(backup, original!, { flag: "wx", mode: 0o600 });
    renameSync(temporary, file);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
  return { file, changed: true, backup };
}

/** 仅基础版允许指定一次 --remove，两个入口都必须指定一个客户端。 */
export function runAgent(command: Command): void {
  try {
    const args = process.argv.slice(2);
    const remove = command === "wp-api" && args.length === 2 && args.includes("--remove");
    const client = remove ? args.find((arg) => arg !== "--remove") : args[0];
    const agent = AGENTS.find((name) => name === client);
    if (!agent || (!remove && args.length !== 1)) {
      const flags = command === "wp-api" ? " [--remove]" : "";
      throw new Error(`Usage: ${command}-agent <${AGENTS.join("|")}>${flags}`);
    }
    process.stdout.write(JSON.stringify(configureAgent(agent, command, remove), null, 2) + "\n");
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  }
}
