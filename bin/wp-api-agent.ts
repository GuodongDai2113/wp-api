#!/usr/bin/env node
import { parseArgs } from "node:util";
import { AGENTS, configureAgent, type AgentConfigOptions } from "../src/agent-config.js";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      /** 指定项目目录，默认读取执行命令时的当前路径。 */
      cwd: { type: "string" },
      /** 配置层级，默认为项目级。 */
      scope: { type: "string", default: "project" },
      /** 覆盖客户端默认配置文件位置。 */
      config: { type: "string" },
      /** 指定服务名称，默认与已有文档一致。 */
      name: { type: "string", default: "wp_api" },
      /** 显式指定账号存储目录。 */
      "account-directory": { type: "string" },
      /** 只输出计划，不修改文件。 */
      "dry-run": { type: "boolean" },
      /** 明确允许替换已有同名条目。 */
      replace: { type: "boolean" },
      /** 显示命令使用说明。 */
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(
      `wp-api-agent [install|remove|list] <${AGENTS.join("|")}>\n  [--scope project|user] [--cwd PATH] [--config FILE] [--name wp_api]\n  [--account-directory PATH] [--dry-run] [--replace]\nDefaults: install, current directory, project scope, encrypted local account storage. Codex TOML is reformatted; original files are backed up.\n`,
    );
  } else {
    const [action, agent] = positionals.length === 1 ? ["install", positionals[0]] : positionals;
    if (
      ![1, 2].includes(positionals.length) ||
      !["install", "remove", "list"].includes(action) ||
      !AGENTS.includes(agent as (typeof AGENTS)[number]) ||
      !["project", "user"].includes(values.scope)
    )
      throw new Error("Invalid arguments. Run wp-api-agent --help.");
    process.stdout.write(
      `${JSON.stringify(
        configureAgent({
          action: action as AgentConfigOptions["action"],
          agent: agent as AgentConfigOptions["agent"],
          cwd: values.cwd ?? process.cwd(),
          scope: values.scope as AgentConfigOptions["scope"],
          config: values.config,
          name: values.name,
          accountDirectory: values["account-directory"],
          dryRun: values["dry-run"],
          replace: values.replace,
        }),
        null,
        2,
      )}\n`,
    );
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
