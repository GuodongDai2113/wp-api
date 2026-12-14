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
const staging = join(output, "staging");
mkdirSync(assets, { recursive: true });
mkdirSync(staging, { recursive: true });

/** 通过 npm 自身的文件选择规则打包，跳过已经完成的构建脚本。 */
function pack(directory, destination) {
  const result = execFileSync(
    process.execPath,
    [process.env.npm_execpath, "pack", "--ignore-scripts", "--json", "--pack-destination", destination, directory],
    {
      encoding: "utf8",
    },
  );
  return JSON.parse(result)[0];
}

/** 首次补发使用已校验的 npm 原包，后续标签直接使用当前提交的构建产物。 */
const archive = `jellydai-wp-api-${manifest.version}.tgz`;
const archivePath = join(assets, archive);
if (tag === "v1.0.1") {
  const response = await fetch(`https://registry.npmjs.org/@jellydai/wp-api/-/wp-api-${manifest.version}.tgz`);
  assert.ok(response.ok, `Cannot download the original npm archive (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "81f607de6114b14c0a051bafbe028b602b42b3492411b6b323b5af0e62fb6d44",
  );
  writeFileSync(archivePath, bytes);
} else {
  assert.equal(pack(".", assets).filename, archive);
}

/** 发布附件包含原包及校验和，GitHub Packages 只使用独立副本。 */
const checksum = createHash("sha256").update(readFileSync(archivePath)).digest("hex");
writeFileSync(join(assets, "SHA256SUMS"), `${checksum}  ${archive}\n`);
execFileSync("tar", ["-xzf", archivePath, "-C", staging, "--strip-components=1"]);
const file = join(staging, "package.json");
const github = JSON.parse(readFileSync(file, "utf8"));
assert.equal(github.name, manifest.name);
assert.equal(github.version, manifest.version);
github.name = "@guodongdai2113/wp-api";
github.publishConfig = { registry: "https://npm.pkg.github.com" };
writeFileSync(file, JSON.stringify(github, null, 2) + "\n");
const mirror = pack(staging, output);
assert.equal(mirror.name, github.name);
assert.equal(mirror.version, manifest.version);
assert.equal(mirror.filename, `guodongdai2113-wp-api-${manifest.version}.tgz`);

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
