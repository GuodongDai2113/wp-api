import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import { resolveProjectRoot } from "../project.js";

/** 为子进程隔离用户目录、项目目录和客户端配置目录。 */
function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "wp-api user "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "project");
  mkdirSync(cwd);
  /** 使用真实命令入口验证参数处理与用户级写入。 */
  function run(...args: string[]) {
    const result = spawnSync(process.execPath, [join(resolveProjectRoot(), "build/bin/wp-api-agent.js"), ...args], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: join(home, ".codex"),
        XDG_CONFIG_HOME: join(home, ".config"),
        CLAUDE_CONFIG_DIR: "",
      },
    });
    if (result.status !== 0) throw new Error(result.stderr);
    return JSON.parse(result.stdout);
  }
  return { home, cwd, run };
}
for (const [agent, path] of Object.entries({
  codex: ".codex/config.toml",
  opencode: ".config/opencode/opencode.jsonc",
  claude: ".claude.json",
  workbuddy: ".workbuddy/mcp.json",
  cursor: ".cursor/mcp.json",
})) {
  test(agent + " writes a direct user command and leaves projects untouched", (t) => {
    const { home, cwd, run } = fixture(t);
    assert.equal(run(agent, "--remove").changed, false);
    assert.deepEqual(readdirSync(home), ["project"]);
    const { file } = run(agent);
    assert.equal(file, join(home, path));
    const text = readFileSync(file, "utf8");
    const data = agent === "codex" ? parseToml(text) : parse(text);
    const servers = data.mcp_servers ?? data.mcp ?? data.mcpServers;
    assert.deepEqual(Object.keys(servers), ["wp-api"]);
    assert.deepEqual(
      { ...servers["wp-api"] },
      agent === "opencode"
        ? { type: "local", command: ["wp-api"], enabled: true, timeout: 300000 }
        : { command: "wp-api" },
    );
    assert.equal(run(agent).changed, false);
    const removed = run(agent, "--remove");
    assert.equal(removed.changed, true);
    assert.equal(readFileSync(removed.backup, "utf8"), text);
    assert.ok(!readFileSync(file, "utf8").includes("wp-api"));
    assert.equal(run("--remove", agent).changed, false);
    assert.deepEqual(readdirSync(cwd), []);
  });
}
test("Rejects missing, unknown and extra arguments before writing", (t) => {
  const { home, run } = fixture(t);
  for (const args of [
    [],
    ["--help"],
    ["--remove"],
    ["--remove", "--remove"],
    ["codex", "--remove", "--remove"],
    ["unknown"],
    ["install", "codex"],
    ["codex", "--scope", "user"],
    ["list", "opencode"],
  ]) {
    assert.throws(() => run(...args), /Usage:/);
  }
  assert.deepEqual(readdirSync(home), ["project"]);
});
test("Installing and removing wp-api leaves other server names unchanged", (t) => {
  const { home, run } = fixture(t);
  const file = join(home, ".claude.json");
  const servers = { wp_api: { command: "wp-api" }, "wp-api-pro": { command: "wp-api-pro" } };
  const original = JSON.stringify({ mcpServers: servers });
  writeFileSync(file, original);
  assert.equal(run("claude", "--remove").changed, false);
  assert.equal(readFileSync(file, "utf8"), original);
  run("claude");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).mcpServers, { ...servers, "wp-api": { command: "wp-api" } });
  run("claude", "--remove");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).mcpServers, servers);
});
test("OpenCode only manages the direct mcp entry", (t) => {
  const { home, run } = fixture(t);
  const dir = join(home, ".config", "opencode");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "opencode.jsonc");
  const servers = { "wp-api": { command: ["wp-api-pro"] } };
  writeFileSync(file, JSON.stringify({ mcp: { servers } }));
  assert.equal(run("opencode", "--remove").changed, false);
  run("opencode");
  const { mcp } = parse(readFileSync(file, "utf8"));
  assert.deepEqual(mcp.servers, servers);
  assert.deepEqual(mcp["wp-api"].command, ["wp-api"]);
});
test("Invalid files and unrelated services remain untouched", (t) => {
  const { home, run } = fixture(t);
  const file = join(home, ".claude.json");
  for (const text of [
    JSON.stringify({ mcpServers: { "wp-api": { command: process.execPath, args: ["/build/bin/wp-api-launch.js"] } } }),
    "{bad",
    '{"mcpServers":[]}',
    '{"mcpServers":{"wp-api":{"command":"other"}}}',
  ]) {
    writeFileSync(file, text);
    assert.throws(() => run("claude"));
    assert.throws(() => run("claude", "--remove"));
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("Removal deletes only the shared Pro entry", (t) => {
  const { home, run } = fixture(t);
  const file = join(home, ".claude.json");
  const other = { command: "other" };
  writeFileSync(
    file,
    JSON.stringify({
      projects: { keep: true },
      mcpServers: { "wp-api": { command: "wp-api-pro" }, wp_api: { command: "wp-api" }, "wp-api-pro": other, other },
    }),
  );
  assert.equal(run("--remove", "claude").changed, true);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    projects: { keep: true },
    mcpServers: { wp_api: { command: "wp-api" }, "wp-api-pro": other, other },
  });
});

test("Switching back changes only the executable in an existing OpenCode command", (t) => {
  const { home, run } = fixture(t);
  const dir = join(home, ".config", "opencode");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "opencode.jsonc");
  const original = {
    mcp: { "wp-api": { type: "local", command: ["wp-api-pro", "--diagnostics"], environment: { KEY: "keep" } } },
  };
  writeFileSync(file, JSON.stringify(original));
  run("opencode");
  original.mcp["wp-api"].command[0] = "wp-api";
  assert.deepEqual(parse(readFileSync(file, "utf8")), original);
});
