import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { replaceContentText } from "../../../features/support/content-utils/index.js";
import { resolveContentInput } from "../../../features/support/files/content.js";

test("Content utilities process text independently of features, files and transport", async () => {
  const directory = fileURLToPath(new URL("../../../../../src/features/support/content-utils/", import.meta.url));
  for (const name of await readdir(directory)) {
    const source = await readFile(join(directory, name), "utf8");
    for (const dependency of ts.preProcessFile(source).importedFiles) {
      assert.ok(
        dependency.fileName.startsWith("./") || dependency.fileName === "parse5",
        `${name}: ${dependency.fileName}`,
      );
    }
  }
  assert.equal(replaceContentText("Hello", { text: "", replacement: "X" }).content, "Hello");
});

test("Inline content takes precedence and UTF-8 byte limits apply to text and files", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-content-input-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "content.html");
  await writeFile(file, "€★");
  assert.equal(await resolveContentInput({ contentFile: file, maxBytes: 6 }), "€★");
  assert.equal(await resolveContentInput({ content: "", contentFile: join(directory, "missing") }), "");
  await assert.rejects(resolveContentInput({ content: "€★", maxBytes: 5 }), /maximum allowed size/);
  await assert.rejects(resolveContentInput({ contentFile: file, maxBytes: 5 }), /maximum allowed size/);
  await assert.rejects(resolveContentInput({ contentFile: directory }), /regular file/);
  await assert.rejects(resolveContentInput({ content: 12 as unknown as string }), /must be a string/);
});
