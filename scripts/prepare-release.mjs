import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 只接受与清单一致的正式版本标签，避免将错误版本标记为最新版本。 */
const tag = process.env.GITHUB_REF_NAME;
const manifest = JSON.parse(readFileSync("package.json", "utf8"));
assert.match(tag, /^v\d+\.\d+\.\d+$/);
assert.equal(tag, `v${manifest.version}`);
assert.equal(manifest.name, "@jellydai/wp-api");

/** 在独立目录准备发行文件，工作区的包名、注册表和锁文件保持不变。 */
const output = "build/release";
const assets = join(output, "assets");
mkdirSync(assets, { recursive: true });

/** 使用已验证的构建产物生成唯一的 npm 安装包，保留原始包名和注册表。 */
const result = execFileSync(
  process.execPath,
  [process.env.npm_execpath, "pack", "--ignore-scripts", "--json", "--pack-destination", assets],
  { encoding: "utf8" },
);
const [pack] = JSON.parse(result);
assert.equal(pack.name, manifest.name);
assert.equal(pack.version, manifest.version);
const archive = pack.filename;
const archivePath = join(assets, archive);

/** 为安装包生成可直接由 sha256sum 校验的摘要文件。 */
const checksum = createHash("sha256").update(readFileSync(archivePath)).digest("hex");
writeFileSync(join(assets, "SHA256SUMS"), `${checksum}  ${archive}\n`);

/** 版本说明可以单独维护，未提供时由 GitHub 自动补充提交记录。 */
const notesFile = `.github/releases/${tag}.md`;
const notes = existsSync(notesFile) ? readFileSync(notesFile, "utf8").trim() + "\n\n" : "";
writeFileSync(
  join(output, "notes.md"),
  notes +
    [
      "## Install from npm",
      "",
      "```sh",
      `npm install -g ${manifest.name}@${manifest.version}`,
      "```",
      "",
      "## Install from the release assets",
      "",
      `Download \`${archive}\` and \`SHA256SUMS\` into the same directory, then run the following commands.`,
      "",
      "```sh",
      "sha256sum -c SHA256SUMS",
      `npm install -g ./${archive}`,
      "```",
      "",
    ].join("\n"),
);
