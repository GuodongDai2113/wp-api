import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import { AGENTS, configureAgent, configPath, type AgentConfigOptions } from "../agent-config.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { resolveProjectRoot } from "../project.js";

/** 创建隔离的测试项目，避免读取或修改真实客户端配置。 */
function fixture(agent: AgentConfigOptions["agent"]): AgentConfigOptions {
  const cwd = mkdtempSync(join(tmpdir(), "wp-api €★ project "));
  return {
    action: "install",
    agent,
    cwd,
    scope: "project",
    config: join(cwd, agent === "codex" ? "config.toml" : "mcp.json"),
    name: "wp_api",
  };
}

for (const agent of AGENTS) {
  test(`${agent}: install, idempotency, conflict, backup and removal`, () => {
    const options = fixture(agent);
    const initial =
      agent === "codex"
        ? '# comment\nmodel = "unchanged"\n[mcp_servers.other]\ncommand = "other"\n[mcp_servers.other.env]\nTOKEN = "keep-private"\n'
        : agent === "opencode"
          ? '{ // retained comment\n"model":"unchanged", "mcp":{"servers":{"other":{"command":["other"]}}}}'
          : '{ // retained comment\n"model":"unchanged", "mcpServers":{"other":{"command":"other"}}}';
    writeFileSync(options.config!, initial);
    const result = configureAgent(options);
    assert.equal(result.changed, true);
    assert.equal(readFileSync(result.backup as string, "utf8"), initial);
    const installed = readFileSync(options.config!, "utf8");
    assert.ok(installed.includes("unchanged"));
    if (agent !== "codex") assert.ok(installed.includes("retained comment"));
    const data = agent === "codex" ? parseToml(installed) : parse(installed);
    const entries = agent === "codex" ? data.mcp_servers : agent === "opencode" ? data.mcp.servers : data.mcpServers;
    assert.ok(entries.other);
    const args = agent === "opencode" ? entries.wp_api.command.slice(1) : entries.wp_api.args;
    assert.deepEqual(args.slice(1), ["--cwd", options.cwd]);
    assert.equal(configureAgent(options).changed, false);
    assert.throws(
      () => configureAgent({ ...options, accountDirectory: join(options.cwd, "other-accounts") }),
      /--replace/,
    );
    assert.equal(
      configureAgent({ ...options, accountDirectory: join(options.cwd, "other-accounts"), replace: true }).changed,
      true,
    );
    const listed = configureAgent({ ...options, action: "list" });
    assert.deepEqual(listed.servers, ["other", "wp_api"]);
    assert.ok(!JSON.stringify(listed).includes("keep-private"));
    assert.equal(configureAgent({ ...options, action: "remove" }).changed, true);
    assert.equal(configureAgent({ ...options, action: "remove" }).changed, false);
    assert.deepEqual(configureAgent({ ...options, action: "list" }).servers, ["other"]);
  });
}

test("dry run and absent removal never create files", () => {
  const options = fixture("codex");
  assert.equal(configureAgent({ ...options, dryRun: true }).dryRun, true);
  assert.equal(configureAgent({ ...options, action: "remove" }).changed, false);
  assert.equal(configureAgent({ ...options, action: "list" }).exists, false);
  assert.equal(existsSync(options.config!), false);
  assert.deepEqual(readdirSync(options.cwd), []);
});

test("invalid config and wrong MCP shapes are left untouched", () => {
  for (const [agent, text] of [
    ["codex", "[broken"],
    ["workbuddy", '{"mcpServers": []}'],
    ["opencode", "{bad"],
  ] as const) {
    const options = fixture(agent);
    writeFileSync(options.config!, text);
    assert.throws(() => configureAgent(options));
    assert.equal(readFileSync(options.config!, "utf8"), text);
    assert.equal(readdirSync(options.cwd).length, 1);
  }
});

test("default project paths and ambiguous OpenCode files", () => {
  const options = { ...fixture("workbuddy"), config: undefined };
  assert.equal(configPath(options), join(options.cwd, ".workbuddy", "mcp.json"));
  assert.equal(configPath({ ...options, agent: "codex" }), join(options.cwd, ".codex", "config.toml"));
  writeFileSync(join(options.cwd, "opencode.json"), "{}");
  writeFileSync(join(options.cwd, "opencode.jsonc"), "{}");
  assert.throws(() => configPath({ ...options, agent: "opencode" }), /--config/);
});

test("OpenCode only edits mcp.servers", () => {
  const options = fixture("opencode");
  writeFileSync(options.config!, '{"mcp":{"other":{"type":"local","command":["other"]}}}');
  configureAgent(options);
  const document = parse(readFileSync(options.config!, "utf8"));
  assert.ok(document.mcp.servers.wp_api);
  assert.equal(document.mcp.wp_api, undefined);
  assert.deepEqual(document.mcp.other, { type: "local", command: ["other"] });
});

test("Single-argument installation rejects legacy clients", () => {
  const options = fixture("codex");
  assert.equal(
    AGENTS.some((name) => String(name) === "opencode-v1"),
    false,
  );
  const output = execFileSync(
    process.execPath,
    [join(resolveProjectRoot(), "build/bin/wp-api-agent.js"), "codex", "--cwd", options.cwd, "--dry-run"],
    { encoding: "utf8" },
  );
  assert.equal(JSON.parse(output).dryRun, true);
});

test("generated command starts a real MCP session from another directory", async () => {
  const options = fixture("workbuddy");

  configureAgent({ ...options, accountDirectory: join(options.cwd, "accounts") });
  const entry = parse(readFileSync(options.config!, "utf8")).mcpServers.wp_api;
  const client = new Client({ name: "installer-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: entry.command,
    args: entry.args,
    cwd: tmpdir(),
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.ok(tools.some((tool) => tool.name === "wp_schema_query"));
    assert.ok(tools.some((tool) => tool.name === "wp_media_upload"));
  } finally {
    await client.close();
  }
});
