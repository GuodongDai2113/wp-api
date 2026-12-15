import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import ts from "typescript";
import { spawnSync } from "node:child_process";

/** 递归读取基础模块源码，确保业务目录重组后没有反向加载拓展。 */
async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory() ? sourceFiles(join(directory, entry.name)) : [join(directory, entry.name)],
      ),
    )
  ).flat();
}

test("Base modules load only native resources and schemas without extension imports", async () => {
  const root = fileURLToPath(new URL("../../../../../src/features/base/", import.meta.url));
  for (const file of await sourceFiles(root)) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(
      source,
      /jelly|chufan|elementor|product_cat|products|rank_math|custom_layout|wp_seo_/i,
      `${file} contains plugin-specific definitions`,
    );
    for (const imported of ts.preProcessFile(source).importedFiles) {
      assert.ok(!imported.fileName.includes("extension/"), `${file} depends on an extension`);
    }
  }
  const entry = new URL("../../../features/base/index.js", import.meta.url).href;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    const base = await import(${JSON.stringify(entry)});
    const schemas = JSON.stringify(base.schema.queryWpSchema({ detail: "full" }));
    for (const schema of base.schema.queryWpSchema({ detail: "full" }).schemas) {
      if (!schema.remoteSchemaPath.startsWith("wp-json/wp/v2/")) throw new Error("Unexpected native schema path");
    }
    if (/jelly|chufan|elementor|product_cat|products|rank_math|custom_layout|wp_seo_/i.test(schemas)) {
      throw new Error("Native schema contains plugin-specific fields");
    }
    console.log(JSON.stringify({
      resources: Object.keys(base.resources.RESOURCE_DEFINITIONS),
      schemas: base.schema.WP_SCHEMA_NAMES,
      install: "installPackage" in base.packages
    }));
  `,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    resources: ["posts", "pages", "categories", "tags"],
    schemas: ["post", "page", "category", "tag", "menu", "settings", "media"],
    install: false,
  });
});
