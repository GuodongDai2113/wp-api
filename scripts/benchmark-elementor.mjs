/** 本地合成文档基准；先运行 npm run build:tests，再运行 node --expose-gc scripts/benchmark-elementor.mjs。 */
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { inspectElementorPage, editElementorPage } from "../build/src/features/extension/elementor/service.js";
const directory = await mkdtemp(join(tmpdir(), "elementor-benchmark-"));
try {
  for (const count of [1000, 10000, 50000]) {
    const data = Array.from({ length: count }, (_, i) => ({ id: i.toString(16).padStart(8, "0"), elType: "container", settings: { title: "示例文本".repeat(20) }, elements: [] }));
    const serialized = JSON.stringify({ format: "wp-api.elementor-page", version: 1, source: { site_url: "https://example.test", post_type: "page", post_id: 1, revision: createHash("sha256").update(JSON.stringify(data)).digest("hex") }, data });
    const dataFile = join(directory, `${count}.json`);
    for (const scenario of ["summary", "exact", "search", "edit1", "edit100"]) {
      const times = [];
      for (let repeat = 0; repeat < 3; repeat++) {
        await writeFile(dataFile, serialized);
        global.gc?.();
        const start = performance.now();
        if (scenario.startsWith("edit")) {
          await editElementorPage({ dataFile, expectedFileSha256: createHash("sha256").update(serialized).digest("hex"), operations: Array.from({ length: Number(scenario.slice(4)) }, (_, i) => ({ op: "update_settings", elementId: data[count - 1 - i].id, settings: { title: "更新" } })) });
        } else {
          await inspectElementorPage({ dataFile, ...(scenario === "exact" ? { elementId: data[count - 1].id } : scenario === "search" ? { searchText: "示例" } : {}) });
        }
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      console.log(JSON.stringify({ elements: count, inputMiB: +(Buffer.byteLength(serialized) / 1048576).toFixed(2), scenario, medianMs: +times[1].toFixed(1), processRssMiB: +(process.memoryUsage().rss / 1048576).toFixed(1) }));
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
