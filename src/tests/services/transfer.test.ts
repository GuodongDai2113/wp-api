import assert from "node:assert/strict";
import test from "node:test";

import { resources } from "../../services/index.js";
import { site, body, page, directory } from "./helpers.js";

import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** 导出和回写均使用同一文章类型。 */
const target = { type: "post", post_type: "post" } as const;

test("导出文件保留可编辑原文并能直接用于批量更新", async (t) => {
  const { client, calls } = site(t, page([{ id: 4, content: { raw: "中文", rendered: "HTML" }, tags: [3] }]), {
    responses: [{ status: 200, body: { id: 4 } }],
  });
  const outputFile = join(await directory(t), "posts.json");
  const result = await resources.listResource(client, { target, outputFile, exportOnly: true });
  assert.ok(result.export);
  const bytes = await readFile(outputFile);
  assert.equal(result.export.sha256, createHash("sha256").update(bytes).digest("hex"));
  const data = { content: "中文", tags: [3] };
  assert.deepEqual(JSON.parse(bytes.toString()), [{ id: 4, data }]);
  assert.equal(calls[0].url.searchParams.get("context"), "edit");
  await resources.updateResources(client, { target, jsonFile: outputFile });
  const requests = body(calls[1]).requests as Array<{
    /** 批量更新中的单条请求正文。 */
    body: unknown;
  }>;
  assert.deepEqual(
    requests.map((request) => request.body),
    [data],
  );
});

test("缺少可编辑原文时导出失败，原文件不变且没有临时文件残留", async (t) => {
  const { client } = site(t, page([{ id: 1, title: { rendered: "HTML" } }]));
  const folder = await directory(t);
  const outputFile = join(folder, "posts.json");
  await writeFile(outputFile, "原文件");
  await assert.rejects(
    resources.listResource(client, { target, outputFile, exportOnly: true, overwrite: true }),
    /raw editable/,
  );
  assert.equal(await readFile(outputFile, "utf8"), "原文件");
  assert.deepEqual(await readdir(folder), ["posts.json"]);
});

test("跨页导出发现总数变化时终止写入并清理临时文件", async (t) => {
  const { client } = site(t, page([{ id: 1 }], 2, 2), page([{ id: 2 }], 3, 2));
  const folder = await directory(t);
  await assert.rejects(
    resources.listResource(client, { target, outputFile: join(folder, "posts.json"), exportOnly: true }),
    /pagination changed/,
  );
  assert.deepEqual(await readdir(folder), []);
});
