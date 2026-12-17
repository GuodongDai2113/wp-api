import assert from "node:assert/strict";
import test from "node:test";

import { resources } from "../../services/index.js";
import { site, body } from "./helpers.js";

/** 批量操作使用内置文章类型。 */
const target = { type: "post", post_type: "post" } as const;

test("批量更新按输入顺序保留部分失败的错误码", async (t) => {
  const { client } = site(t, {
    responses: [
      { status: 200, body: { id: 7 } },
      { status: 403, body: { code: "rest_forbidden", message: "Denied" } },
    ],
  });
  const result = await resources.batchUpdateResources(client, { target, ids: [7, 9], data: { title: "新标题" } });
  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 1);
  assert.deepEqual(
    result.items.map((item) => item.id),
    [7, 9],
  );
  assert.equal(result.items[1].error?.code, "rest_forbidden");
});

test("第二批网络中断后区分已完成、结果未知与尚未执行的条目", async (t) => {
  const ids = Array.from({ length: 51 }, (_, i) => i + 1);
  const { client } = site(
    t,
    { responses: ids.slice(0, 25).map((id) => ({ status: 200, body: { id } })) },
    new Error("connection lost"),
  );
  const result = await resources.batchUpdateResources(client, { target, ids, data: { title: "更新" } });
  assert.equal(result.succeeded, 25);
  assert.equal(result.unknown, 25);
  assert.equal(result.notExecuted, 1);
  assert.equal(result.items[25].state, "unknown");
  assert.equal(result.items[50].state, "not_executed");
});

test("批量删除收到普通文章时不能仅凭 HTTP 成功认定删除完成", async (t) => {
  for (const force of [false, true]) {
    const { client } = site(t, { responses: [{ status: 200, body: { id: 7, status: "draft" } }] });
    const result = await resources.deleteResources(client, { target, ids: [7], force });
    assert.deepEqual(result.items, [{ index: 0, id: 7, success: null, state: "unknown" }]);
  }
});

test("分类父级互相引用时阻止整批写入", async (t) => {
  const { client } = site(t);
  await assert.rejects(
    resources.updateResources(client, {
      target: { type: "taxonomy", taxonomy: "category" },
      items: [
        { id: 1, data: { parent: 2 } },
        { id: 2, data: { parent: 1 } },
      ],
    }),
    /cycle/,
  );
});

test("批量调整页面层级时先校验远程父级再写入", async (t) => {
  const { client, calls } = site(t, { id: 3, parent: 0 }, { responses: [{ status: 200, body: { id: 7 } }] });
  await resources.updateResources(client, {
    target: { type: "post", post_type: "page" },
    ids: [7],
    data: { parent: 3 },
  });
  assert.deepEqual(
    calls.map((call) => call.route),
    ["/wp/v2/pages/3", "/batch/v1"],
  );
});

test("批量创建仅回传来源编号，子请求使用 SDK 注册路径和原生字段", async (t) => {
  const { client, calls } = site(t, {
    responses: [
      { status: 201, body: { id: 23 } },
      { status: 400, body: { code: "invalid", message: "Invalid" } },
    ],
  });
  const result = await resources.batchCreateResources(client, {
    target,
    items: [
      { id: 1, data: { featuredMedia: 0, categories: [], title: "新文章" } },
      { id: 2, data: { title: "第二篇" } },
    ],
  });
  assert.deepEqual(result.items[0], { index: 0, sourceId: 1, id: 23, success: true });
  assert.equal(result.items[1].sourceId, 2);
  assert.equal(result.items[1].success, false);
  const [first] = body(calls[0]).requests as Array<{
    /** SDK 编码后的子请求路径。 */
    path: string;
    /** 不应携带来源编号的写入数据。 */
    body: unknown;
  }>;
  assert.match(first.path, /^\/wp\/v2\/posts\?/);
  assert.deepEqual(first.body, { featured_media: 0, categories: [], title: "新文章" });
});

test("批量提交前拒绝重复目标、非法分类和条目中的本地文件", async (t) => {
  const { client } = site(t);
  const first = { id: 1, data: { title: "第一项" } };
  for (const item of [
    first,
    { id: 2, data: { tags: [1, 1] } },
    { id: 2, data: { title: "第二项", contentFile: "unexpected.html" } },
  ]) {
    await assert.rejects(
      resources.batchUpdateResources(client, { target, items: [first, item] }),
      /duplicate|unsupported|contentFile/i,
    );
  }
});
