import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/** 在临时目录安装已构建的发行包，防止源码目录中的开发依赖掩盖缺失的运行时依赖。 */
const directory = mkdtempSync(join(tmpdir(), "wp-api-install-"));
try {
  const [pack] = JSON.parse(
    execFileSync(
      process.execPath,
      [process.env.npm_execpath, "pack", "--ignore-scripts", "--json", "--pack-destination", directory],
      { encoding: "utf8" },
    ),
  );
  execFileSync(
    process.execPath,
    [
      process.env.npm_execpath,
      "install",
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      "--prefix",
      directory,
      join(directory, pack.filename),
    ],
    { cwd: directory, stdio: "inherit" },
  );

  /** 从实际安装的清单解析启动路径，并检查三个命令入口。 */
  const root = join(directory, "node_modules", pack.name);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest.bin).sort(), ["wp-api", "wp-api-agent", "wp-api-config"]);
  for (const entry of Object.values(manifest.bin)) {
    assert.match(readFileSync(join(root, entry), "utf8"), /^#!\/usr\/bin\/env node/);
  }

  /** 从项目外执行版本查询，验证命令只输出安装包版本并及时退出。 */
  assert.equal(
    execFileSync(process.execPath, [join(root, manifest.bin["wp-api"]), "--version"], {
      cwd: directory,
      encoding: "utf8",
      timeout: 10000,
    }),
    `${pack.version}\n`,
  );

  /** 使用独立进程验证标准输入输出握手和本地查询，不读取真实账号。 */
  const client = new Client({ name: "installation-check", version: pack.version });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(root, manifest.bin["wp-api"]), "--account-directory", join(directory, "accounts")],
        cwd: directory,
      }),
    );
    assert.equal((await client.listTools()).tools.length, 23);
    const result = await client.callTool({ name: "wp_schema_query", arguments: { schema: "post" } });
    assert.ok(!result.isError && result.structuredContent);
    console.log(`Verified installation of ${pack.name}@${pack.version}.`);
  } finally {
    await client.close();
  }
} finally {
  rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
}
