import assert from "node:assert/strict";
import test from "node:test";
import { defineEndpoint, resolveEndpoint } from "../../core/wordpress/rest/endpoint.js";

/** 验证端点定义会移除命名空间和路径两侧的斜杠。 */
test("defineEndpoint 规范化命名空间和资源路径", () => {
  assert.deepEqual(defineEndpoint("/wp/v2/", "/posts/"), {
    namespace: "wp/v2",
    path: "posts"
  });
});

/** 验证端点解析会安全编码动态路径参数。 */
test("resolveEndpoint 替换并编码路径参数", () => {
  const endpoint = defineEndpoint("jelly/v1", "products/:productId/variants/:variantId");

  assert.equal(
    resolveEndpoint(endpoint, { productId: 42, variantId: "blue / large" }),
    "jelly/v1/products/42/variants/blue%20%2F%20large"
  );
});

/** 验证缺少必需路径参数时会立即拒绝构建请求路径。 */
test("resolveEndpoint 拒绝缺失的路径参数", () => {
  const endpoint = defineEndpoint("wp/v2", "posts/:id");

  assert.throws(() => resolveEndpoint(endpoint), /Missing endpoint parameter: id/);
});

/** 验证空命名空间和空资源路径均不能形成端点定义。 */
test("defineEndpoint 拒绝空端点定义", () => {
  assert.throws(() => defineEndpoint(" ", "posts"), /namespace must not be empty/);
  assert.throws(() => defineEndpoint("wp/v2", " / "), /path must not be empty/);
});

/** WordPress REST 端点测试。 */
