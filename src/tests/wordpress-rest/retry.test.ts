import assert from "node:assert/strict";
import test from "node:test";
import { NetworkError } from "../../core/errors/network-error.js";
import { executeWithRetry } from "../../core/transport/retry.js";

/** 测试中记录的单次重试通知。 */
interface RetryNotification {
  /** 当前是第几次重试。 */
  retryNumber: number;
  /** 本次重试前的等待时长，单位为毫秒。 */
  delayMs: number;
}

/** 验证可重试异常会按指定次数重试并最终返回成功结果。 */
test("executeWithRetry 重试可重试异常", async () => {
  let calls = 0;
  const notifications: RetryNotification[] = [];

  const result = await executeWithRetry(
    async () => {
      calls += 1;
      if (calls < 3) throw new NetworkError("temporary network failure");
      return "success";
    },
    {
      attempts: 2,
      delayMs: 0,
      onRetry: (_error, retryNumber, delayMs) => notifications.push({ retryNumber, delayMs })
    }
  );

  assert.equal(result, "success");
  assert.equal(calls, 3);
  assert.deepEqual(notifications, [
    { retryNumber: 1, delayMs: 0 },
    { retryNumber: 2, delayMs: 0 }
  ]);
});

/** 验证普通异常默认不会进入重试流程。 */
test("executeWithRetry 不重试普通异常", async () => {
  let calls = 0;

  await assert.rejects(
    () => executeWithRetry(
      async () => {
        calls += 1;
        throw new Error("permanent failure");
      },
      { attempts: 3, delayMs: 0 }
    ),
    /permanent failure/
  );
  assert.equal(calls, 1);
});

/** 验证自定义判断器可以控制普通异常是否重试。 */
test("executeWithRetry 支持自定义重试判断", async () => {
  let calls = 0;

  const value = await executeWithRetry(
    async () => {
      calls += 1;
      if (calls === 1) throw new Error("retry once");
      return 42;
    },
    { attempts: 1, delayMs: 0, shouldRetry: () => true }
  );

  assert.equal(value, 42);
  assert.equal(calls, 2);
});

/** 验证已经取消的操作不会执行首次调用。 */
test("executeWithRetry 响应预先取消的信号", async () => {
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  let calls = 0;

  await assert.rejects(
    () => executeWithRetry(
      async () => {
        calls += 1;
      },
      { attempts: 2, delayMs: 0, signal: controller.signal }
    ),
    /cancelled/
  );
  assert.equal(calls, 0);
});

/** 验证非法重试次数和延迟会在执行操作前被拒绝。 */
test("executeWithRetry 校验重试配置", async () => {
  await assert.rejects(
    () => executeWithRetry(async () => undefined, { attempts: -1, delayMs: 0 }),
    /Retry attempts/
  );
  await assert.rejects(
    () => executeWithRetry(async () => undefined, { attempts: 0, delayMs: -1 }),
    /Retry delay/
  );
});

/** WordPress REST 重试测试。 */
