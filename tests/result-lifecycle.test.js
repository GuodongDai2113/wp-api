import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, open, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { ManagedResultStore } from "../build/mcp/result-store.js";
import { toToolResult } from "../build/mcp/tool-result.js";

/** 在独立进程中写入结果，覆盖真正的进程重启和共享目录竞争。 */
function childPut(directory, bytes, ttl = 3600000) {
  return new Promise((resolve, reject) => {
    const script = `import {ManagedResultStore} from './build/mcp/result-store.js'; const s=new ManagedResultStore({resultDirectory:process.argv[1],resultMaxBytes:100,resultTtlMs:Number(process.argv[3])}); console.log(JSON.stringify(await s.put(JSON.stringify({text:'x'.repeat(Number(process.argv[2]))}))));`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, directory, String(bytes), String(ttl)], { windowsHide: true });
    let output = ""; let errors = "";
    child.stdout.on("data", (data) => { output += data; }); child.stderr.on("data", (data) => { errors += data; });
    child.on("error", reject);
    child.on("close", (code) => { if (code) reject(new Error(errors)); else resolve(JSON.parse(output)); });
  });
}

/** 不同进程的结果共用总预算，旧结果过期可清理，但用户文件和旧格式文件不推测归属。 */
test("managed results enforce cross-process capacity and clean restarted expirations", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-lifecycle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const expired = await childPut(directory, 10, 1);
  await childPut(directory, 60);
  await assert.rejects(readFile(expired.file_path), /ENOENT/);
  const managed = join(directory, "managed-results");
  await writeFile(join(managed, "user.json"), "keep");
  await Promise.all([childPut(directory, 60), childPut(directory, 60)]);
  const names = (await readdir(managed)).filter((name) => name.startsWith("wp-api-result-v1-"));
  assert.equal(names.length, 1);
  assert.equal(await readFile(join(managed, "user.json"), "utf8"), "keep");
  // 模拟进程持有主锁后退出，后继进程应确认 PID 已死亡再安全回收。
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", "import {lockResultDirectory} from './build/mcp/result-lock.js'; await lockResultDirectory(process.argv[1]);", managed], { windowsHide: true });
    child.on("error", reject);
    child.on("close", (code) => code ? reject(new Error(`lock child exited ${code}`)) : resolve());
  });
  await childPut(directory, 60);
});

/** 模拟真正写文件阶段的磁盘满错误，检查残留清理及已经完成的写入回执。 */
test("ENOSPC during result write preserves remote receipt and removes partial files", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "wp-api-enospc-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const probe = await open(join(directory, "probe"), "w");
  const prototype = Object.getPrototypeOf(probe);
  await probe.close();
  const original = prototype.writeFile;
  let writes = 0;
  // owner 文件通过 fs.writeFile 写入；只模拟结果 FileHandle 的写入失败。
  t.mock.method(prototype, "writeFile", async function (...args) {
    writes++;
    if (String(args[0]).length > 8000) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    return original.apply(this, args);
  });
  const result = await toToolResult("wp_resource_create", { id: 45, content: "x".repeat(9000) }, { resultDirectory: directory });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.result.summary.id, 45);
  assert.equal(result.structuredContent.result.deliveryError.code, "result_delivery_failed");
  assert.ok(writes > 0);
  assert.deepEqual((await readdir(join(directory, "managed-results"))).filter((name) => name.startsWith("wp-api-result-v1-")), []);
});
