import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** 递归收集 core 源码文件，以验证所有层级的模块依赖。 */
async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map(async (entry) =>
        entry.isDirectory()
          ? sourceFiles(resolve(directory, entry.name))
          : entry.name.endsWith(".ts")
            ? [resolve(directory, entry.name)]
            : [],
      ),
    )
  ).flat();
}

test("Core stays independent of features, MCP, UI and application settings", async () => {
  const root = fileURLToPath(new URL("../../../../src/core/", import.meta.url));
  for (const file of await sourceFiles(root)) {
    const source = await readFile(file, "utf8");
    for (const imported of ts.preProcessFile(source).importedFiles) {
      const name = imported.fileName;
      if (!name.startsWith(".")) {
        assert.ok(name.startsWith("node:") || name === "zod", `${file} imports application dependency ${name}`);
        continue;
      }
      const target = relative(root, resolve(dirname(file), name));
      assert.ok(!isAbsolute(target) && !target.startsWith(".."), `${file} imports a module outside core: ${name}`);
    }
  }
});

test("Direct client requests load account storage lazily", async () => {
  const file = fileURLToPath(new URL("../../../../src/core/client.ts", import.meta.url));
  const source = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest, true);
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text.includes("accounts/")) {
      assert.equal(
        statement.importClause?.isTypeOnly,
        true,
        "Load accounts on demand to avoid circular imports and implicit file access.",
      );
    }
  }
});
