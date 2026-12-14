import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** 递归收集 core 源码文件，以验证所有层级的模块依赖。 */
async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(async (entry) => entry.isDirectory()
    ? sourceFiles(resolve(directory, entry.name))
    : entry.name.endsWith(".ts") ? [resolve(directory, entry.name)] : []))).flat();
}

test("core 源码不依赖业务、MCP、页面或应用环境配置", async () => {
  const root = fileURLToPath(new URL("../../../../src/core/", import.meta.url));
  for (const file of await sourceFiles(root)) {
    const source = await readFile(file, "utf8");
    for (const imported of ts.preProcessFile(source).importedFiles) {
      const name = imported.fileName;
      if (!name.startsWith(".")) {
        assert.ok(name.startsWith("node:") || name === "zod", `${file} 引入了应用依赖 ${name}`);
        continue;
      }
      const target = relative(root, resolve(dirname(file), name));
      assert.ok(!isAbsolute(target) && !target.startsWith(".."), `${file} 的依赖越过 core 边界：${name}`);
    }
  }
});

test("直接使用请求实体时不预先装载账号文件模块", async () => {
  const file = fileURLToPath(new URL("../../../../src/core/client.ts", import.meta.url));
  const source = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest, true);
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text.includes("accounts/")) {
      assert.equal(statement.importClause?.isTypeOnly, true, "账号加载应按需执行，避免循环依赖和隐式文件访问");
    }
  }
});
