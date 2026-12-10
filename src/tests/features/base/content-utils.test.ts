import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { addLinkToContent, listLinksInContent, replaceContentText } from "../../../features/support/content-utils/index.js";
import { resolveContentInput } from "../../../features/base/resources/input.js";
import { manageLink, queryLinks, type LinkInput } from "../../../features/base/links/service.js";
import { mockClient, jsonResponse } from "../helpers.js";

test("正文工具只处理文本，不引用业务、文件或通信模块", async () => {
  const directory = fileURLToPath(new URL("../../../../../src/features/support/content-utils/", import.meta.url));
  for (const name of await readdir(directory)) {
    const source = await readFile(join(directory, name), "utf8");
    for (const dependency of ts.preProcessFile(source).importedFiles) {
      assert.ok(dependency.fileName.startsWith("./") || dependency.fileName === "parse5", `${name}: ${dependency.fileName}`);
    }
  }
  assert.deepEqual(listLinksInContent(addLinkToContent("<p>Hello</p>", { text: "Hello", href: "/about" }).content), [
    { index: 0, href: "/about", text: "Hello" }
  ]);
  assert.equal(replaceContentText("Hello", { text: "", replacement: "X" }).content, "Hello");
  assert.equal(addLinkToContent("Hello", { text: "", href: "/about" }).updated, false);
});

test("资源输入服务保持内联优先并限制 UTF-8 和文件大小", async t => {
  const directory = await mkdtemp(join(tmpdir(), "wp-content-input-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "content.html");
  await writeFile(file, "中文");
  assert.equal(await resolveContentInput({ contentFile: file, maxBytes: 6 }), "中文");
  assert.equal(await resolveContentInput({ content: "", contentFile: join(directory, "missing") }), "");
  await assert.rejects(resolveContentInput({ content: "中文", maxBytes: 5 }), /maximum allowed size/);
  await assert.rejects(resolveContentInput({ contentFile: file, maxBytes: 5 }), /maximum allowed size/);
  await assert.rejects(resolveContentInput({ contentFile: directory }), /regular file/);
  await assert.rejects(resolveContentInput({ content: 12 as unknown as string }), /must be a string/);
});

test("链接服务在请求前拒绝非法操作与 URL，缺少原始正文时不写回渲染内容", async () => {
  const mock = mockClient(() => jsonResponse({ id: 1, content: { rendered: "<p>Rendered</p>" } }));
  const input = { resource: "posts", id: 1, action: "add", text: "Hello", href: "/about" } as const;
  await assert.rejects(manageLink(mock.client, { ...input, action: "unknown" } as unknown as LinkInput), /Link action/);
  await assert.rejects(manageLink(mock.client, { ...input, href: "javascript:alert(1)" }), /HTTP/);
  await assert.rejects(manageLink(mock.client, { ...input, text: "" }), /requires text/);
  await assert.rejects(manageLink(mock.client, { ...input, resource: "categories" }), /post resource/);
  assert.equal(mock.requests.length, 0);
  await assert.rejects(queryLinks(mock.client, { resource: "posts", id: 1 }), /raw post content/);
  assert.equal(mock.requests.length, 1);
});
