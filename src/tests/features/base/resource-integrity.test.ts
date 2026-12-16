import { createWordPressRegistry } from "../../../includes/index.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  businessRegistry,
  createResourceResolver,
  resolveResourceTarget,
} from "../../../features/base/resources/definitions.js";
import {
  listResource,
  countResource,
  updateResources,
  createResources,
} from "../../../features/base/resources/service.js";
import { writeJsonArrayAtomically } from "../../../features/support/files/json.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

/** 独立注册表中的路由与分类字段冲突在解析时拒绝，默认注册表不受影响。 */
test("Resource resolution rejects ambiguous routes and field collisions", () => {
  for (const fields of [[], ["status"], ["genres", "genres"]]) {
    const registry = createWordPressRegistry();
    registry.register_post_type("book", { show_in_rest: true, rest_base: fields.length ? "books" : "posts" });
    for (const [index, field] of fields.entries())
      registry.register_taxonomy("genre" + index, "book", { show_in_rest: true, rest_base: field });
    assert.throws(() => createResourceResolver(registry)("post", "book"), /Duplicate|reserved/);
    assert.throws(() => resolveResourceTarget("post", "book"), /Unknown/);
  }
});

/** 使用同一扩展定义验证查询、导出与回写的分类法映射一致。 */
test("Dynamic taxonomies survive export and import with stable paging and digest", async (t) => {
  businessRegistry.register_post_type("guide", { show_in_rest: true, rest_base: "guides" });
  businessRegistry.register_taxonomy("region", "guide", { show_in_rest: true, rest_base: "regions" });
  const dir = await mkdtemp(join(tmpdir(), "resource-map-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const outputFile = join(dir, "guides.json");
  const target = resolveResourceTarget("post", "guide");
  const mock = mockClient(({ init }) =>
    init.method === "GET"
      ? jsonResponse([{ id: 4, regions: [5], content: { raw: "正文\u2028文本", rendered: "changed" } }], 200, [1, 1])
      : jsonResponse({ responses: [{ status: 200, body: { id: 4 } }] }),
  );
  const result = await listResource(mock.client, { target, outputFile, exportOnly: true, taxonomies: { region: [5] } });
  const params = mock.requests[0].url.searchParams;
  assert.equal(params.get("regions"), "5");
  assert.equal(params.get("orderby"), "id");
  const file = await readFile(outputFile);
  assert.equal(result.export?.sha256, createHash("sha256").update(file).digest("hex"));
  assert.equal(result.export?.bytes, file.length);
  assert.deepEqual(JSON.parse(file.toString()), [
    { id: 4, data: { content: "正文\u2028文本", taxonomies: { region: [5] } } },
  ]);
  await updateResources(mock.client, { target, jsonFile: outputFile });
  assert.deepEqual((requestBody(mock.requests[1]).requests as { body: unknown }[])[0].body, {
    regions: [5],
    content: "正文\u2028文本",
  });
  assert.equal((await countResource(mock.client, { target })).perPage, 20);
});

/** 校验原子导出拒绝跨页重复、分页漂移、缺项、渲染结果和超限数据。 */
test("Invalid exports preserve the existing file and remove temporary files", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "resource-atomic-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const outputFile = join(dir, "original.json");
  await writeFile(outputFile, "original");
  for (const mode of ["duplicate", "drift", "incomplete", "rendered"]) {
    const mock = mockClient((_, index) =>
      index === 0
        ? jsonResponse(
            Array.from({ length: 100 }, (_, i) => ({ id: i + 1, title: { raw: "Title" } })),
            200,
            [101, 2],
          )
        : jsonResponse(
            mode === "incomplete"
              ? []
              : [
                  {
                    id: mode === "duplicate" ? 100 : 101,
                    title: mode === "rendered" ? { rendered: "HTML" } : { raw: "Title" },
                  },
                ],
            200,
            [mode === "drift" ? 102 : 101, 2],
          ),
    );
    await assert.rejects(
      listResource(mock.client, {
        target: { type: "post", post_type: "post" },
        outputFile,
        exportOnly: true,
        overwrite: true,
      }),
      /Duplicate|changed|Incomplete|raw editable/,
    );
  }
  /** 生成超过测试上限的单条导出记录。 */
  async function* oversized() {
    yield { title: "中文内容" };
  }
  await assert.rejects(writeJsonArrayAtomically({ outputFile, overwrite: true }, oversized(), 8), /maximum/);
  assert.equal(await readFile(outputFile, "utf8"), "original");
  assert.deepEqual(await readdir(dir), ["original.json"]);
});

/** 父级校验拒绝自指、批内循环、不存在的祖先以及远端已有的回环。 */
test("Hierarchy validation rejects invalid parent chains before any writes", async () => {
  const target = { type: "taxonomy", taxonomy: "category" } as const;
  const mock = mockClient(({ url }) =>
    url.pathname.endsWith("/9")
      ? jsonResponse({ code: "missing", message: "missing" }, 404)
      : url.pathname.endsWith("/1")
        ? jsonResponse({ id: 1, parent: 0 })
        : jsonResponse({ id: 2, parent: 1 }),
  );
  await assert.rejects(updateResources(mock.client, { target, id: 1, data: { parent: 1 } }), /cycle/);
  await assert.rejects(
    updateResources(mock.client, {
      target,
      items: [
        { id: 1, data: { parent: 2 } },
        { id: 2, data: { parent: 1 } },
      ],
    }),
    /cycle/,
  );
  assert.equal(mock.requests.length, 0);
  await assert.rejects(updateResources(mock.client, { target, id: 1, data: { parent: 2 } }), /cycle/);
  await assert.rejects(createResources(mock.client, { target, data: { name: "New", parent: 9 } }), /missing/);
  assert.ok(mock.requests.every((r) => r.init.method === "GET"));
});
