import assert from "node:assert/strict";
import test from "node:test";
import { resources } from "../../services/index.js";
import { site } from "./helpers.js";

for (const [resource, path] of [
  ["postTypes", "types"],
  ["taxonomies", "taxonomies"],
  ["statuses", "statuses"],
] as const) {
  test(resource + " 的目录和详情保留原生键名且不改变写入权限", async (t) => {
    const row = { slug: "example", name: "Example", rest_base: "examples", rest_namespace: "wp/v2", pluginKey: 42 };
    const { client, calls } = site(t, { example: row }, row);
    assert.deepEqual(await resources.queryRegistry(client, { resource, operation: "list" }), { example: row });
    assert.deepEqual(
      await resources.queryRegistry(client, { resource, operation: "get", name: "example", context: "edit" }),
      row,
    );
    assert.deepEqual(
      calls.map((c) => c.route),
      ["/wp/v2/" + path, "/wp/v2/" + path + "/example"],
    );
    assert.equal(calls[1].url.searchParams.get("context"), "edit");
    assert.equal(resources.getResourceNames().includes("example"), false);
  });
}
test("目录操作拒绝非法路径和不适用的名称", async (t) => {
  const { client } = site(t);
  await assert.rejects(
    resources.queryRegistry(client, { resource: "statuses", operation: "get", name: "../posts" }),
    /valid name/,
  );
  await assert.rejects(
    resources.queryRegistry(client, { resource: "postTypes", operation: "list", name: "post" }),
    /valid name/,
  );
});
