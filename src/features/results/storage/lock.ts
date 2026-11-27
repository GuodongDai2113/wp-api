import { link, open, readFile, unlink, writeFile } from "node:fs/promises";
/** 管理大型结果目录的跨进程排他锁。 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";

/** 判定锁持有进程是否已退出；权限不足或未知状态按存活处理，不能抢占活跃锁。 */
function processExited(pid: unknown): boolean {
  if (!Number.isSafeInteger(pid) || (pid as number) <= 0) return false;
  try { process.kill(pid as number, 0); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
}

/** 使用已完整写入的 owner 文件硬链接排他占锁，避免进程崩溃留下半写的主锁。 */
export async function lockResultDirectory(directory: string): Promise<() => Promise<void>> {
  const lockPath = join(directory, ".wp-api-results.lock");
  const reapPath = join(directory, ".wp-api-results.reap");
  const ownerPath = join(directory, `.wp-api-owner-${process.pid}-${randomUUID()}`);
  await writeFile(ownerPath, JSON.stringify({ pid: process.pid }), { flag: "wx", mode: 0o600 });
  const deadline = Date.now() + 5000;
  try {
    while (true) {
      try {
        await link(ownerPath, lockPath);
        return async () => { await unlink(lockPath); };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      // 单独的回收锁防止两个进程同时清理同一个死亡持有者，误删后来者的锁。
      const reaper = await open(reapPath, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
        return undefined;
      });
      if (reaper) {
        try {
          const owner = await readFile(lockPath, "utf8").then((text) => JSON.parse(text)).catch(() => undefined);
          if (owner && processExited(owner.pid)) await unlink(lockPath).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
        } finally { await reaper.close(); await unlink(reapPath); }
      }
      if (Date.now() >= deadline) throw new Error("result_store_busy: another process holds the result lock; retry the read, not a completed write.");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } finally { await unlink(ownerPath); }
}
