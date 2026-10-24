import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listResource, countResource } from "../build/mcp/tools/resources.js";
import { listResourceSeo } from "../build/mcp/tools/seo.js";
import { registerWpApiTools } from "../build/mcp/server.js";

/** 覆盖文章、分类和 SEO 导出，确保共享选项不丢失各领域的原始数据。 */
const scenarios = [
  { name: "post", run: listResource, input: { target: { type: "post", resource: "posts" } }, entity: { title: { raw: "原始标题" }, content: { raw: "完整正文" }, meta: { flag: true } }, expected: "完整正文" },
  { name: "taxonomy", run: listResource, input: { target: { type: "taxonomy", resource: "categories" } }, entity: { name: "分类", description: "完整描述", parent: 5, meta: { flag: true } }, expected: "完整描述" },
  { name: "seo", run: listResourceSeo, input: { resource: "posts" }, entity: { meta: { rank_math_title: "SEO 标题", rank_math_description: "SEO 描述", rank_math_focus_keyword: "关键词" } }, expected: "SEO 描述" }
];

for (const scenario of scenarios) {
  /** 仅导出两页只发两次请求，保留筛选及完整导出字段，并验证失败时的原子保护。 */
  test(`${scenario.name} exportOnly skips preview and preserves atomic export`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "wp-api-export-only-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const outputFile = join(directory, "export.csv");
    const queries = [];
    let fail = false;
    const client = {
      /** 模拟两页完整实体；第二页可失败，以验证已有文件不会被部分结果覆盖。 */
      async list(route, query) {
        queries.push(query);
        if (fail && query.page === 2) throw new Error("upstream failed");
        return { items: [{ id: query.page, ...scenario.entity }], pagination: { total: 2, totalPages: 2 } };
      }
    };
    const input = { ...scenario.input, outputFile, exportOnly: true, search: "筛选", include: [1, 2], page: 9, perPage: 3 };
    const result = await scenario.run(client, input);
    assert.deepEqual(result, { exportOnly: true, export: { file_path: outputFile, rows: 2, totalPages: 2 } });
    assert.equal(queries.length, 2);
    assert.deepEqual(queries.map((query) => query.page), [1, 2]);
    for (const query of queries) {
      assert.equal(query.per_page, 100);
      assert.equal(query.search, "筛选");
      assert.equal(query.include, "1,2");
      if (scenario.name !== "seo") {
        assert.equal(query.context, "edit");
        assert.equal(query._fields, undefined);
      }
    }
    assert.ok((await readFile(outputFile, "utf8")).includes(scenario.expected));
    await writeFile(outputFile, "keep existing", "utf8");
    fail = true;
    await assert.rejects(() => scenario.run(client, { ...input, overwrite: true }), /upstream failed/);
    assert.equal(await readFile(outputFile, "utf8"), "keep existing");
    assert.deepEqual(await readdir(directory), ["export.csv"]);
    const before = queries.length;
    await assert.rejects(() => scenario.run(client, { ...scenario.input, exportOnly: true }), /requires outputFile/);
    await assert.rejects(() => scenario.run(client, { ...input, exportOnly: "true" }), /boolean/);
    assert.equal(queries.length, before);
  });
}

/** 空集合和整页边界均按调用方页大小计算，默认保持 100 条的计数分页语义。 */
test("count uses one ID and calculates empty and exact page boundaries", async () => {
  for (const total of [0, 1, 100, 101]) {
    const result = await countResource({
      /** 返回单条页对应的分页头，验证结果总页数不直接复制上游值。 */
      async list(route, query) {
        assert.equal(query.per_page, 1);
        return { items: [], pagination: { total, totalPages: total } };
      }
    }, { target: { type: "post", resource: "posts" } });
    assert.equal(result.totalPages, Math.ceil(total / 100));
    assert.equal(result.perPage, 100);
  }
});

/** MCP 工具发现必须暴露仅导出选项，并在 schema 层拒绝字符串布尔值。 */
test("exportOnly is available in both MCP list schemas", () => {
  const definitions = new Map();
  registerWpApiTools({
    /** 收集真实工具注册定义，验证公开接口而非仅测试领域函数。 */
    registerTool(name, definition) { definitions.set(name, definition); }
  });
  for (const name of ["wp_resource_list", "wp_seo_list"]) {
    const schema = definitions.get(name).inputSchema.exportOnly;
    assert.equal(schema.safeParse(true).success, true);
    assert.equal(schema.safeParse(undefined).success, true);
    assert.equal(schema.safeParse("true").success, false);
  }
});
