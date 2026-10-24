import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { resolveWordPressClient } from "../build/mcp/client-registry.js";

/** 在明确指定的本地站点创建临时草稿，核验真实 batch 投影并在 finally 删除测试资源。 */
async function verify(name) {
  if (!name || !name.endsWith(".local")) throw new Error("Specify an authorized .local client.");
  const client = await resolveWordPressClient({ client: name });
  const report = { client: name, verifiedAt: new Date().toISOString(), resourceProjection: false, seoProjection: false, readback: false, cleaned: false };
  let id;
  try {
    const created = await client.create("posts", { title: `wp-api verification ${Date.now()}`, status: "draft", content: "Temporary projection verification." }, { _fields: "id,status" });
    id = created.id;
    assert.ok(Number.isSafeInteger(id) && id > 0);
    const first = await client.requestApiPath("batch/v1", { method: "POST", body: { requests: [
      { method: "POST", path: `/wp/v2/posts/${id}?_fields=id,status`, body: { status: "draft" } }
    ] } });
    const resource = first.data.responses[0];
    assert.ok(resource.status >= 200 && resource.status < 300);
    assert.deepEqual(Object.keys(resource.body).sort(), ["id", "status"]);
    assert.equal(resource.body.id, id); assert.equal(resource.body.status, "draft");
    report.resourceProjection = true;
    const seo = { rank_math_title: "Temporary SEO verification", rank_math_description: "Verification only", rank_math_focus_keyword: "verification" };
    const second = await client.requestApiPath("batch/v1", { method: "POST", body: { requests: [
      { method: "POST", path: `/wp/v2/posts/${id}?_fields=id,meta`, body: { meta: seo } }
    ] } });
    const response = second.data.responses[0];
    assert.ok(response.status >= 200 && response.status < 300);
    assert.deepEqual(Object.keys(response.body).sort(), ["id", "meta"]);
    for (const [key, value] of Object.entries(seo)) assert.equal(response.body.meta[key], value);
    report.seoProjection = true;
    const readback = await client.get("posts", id, { context: "edit", _fields: "id,status,meta" });
    for (const [key, value] of Object.entries(seo)) assert.equal(readback.meta[key], value);
    assert.equal(readback.status, "draft"); report.readback = true;
  } finally {
    if (id) {
      const removed = await client.delete("posts", id, { force: true });
      report.cleaned = removed.deleted === true;
      if (!report.cleaned) throw new Error(`Test post ${id} cleanup was not confirmed.`);
    }
  }
  return report;
}

const report = await verify(process.argv[2]);
await writeFile(process.argv[3] ?? "LIVE_VERIFICATION.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report));
