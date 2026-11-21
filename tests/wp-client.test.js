import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createHash, createHmac } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import sharp from "sharp";

import { WordPressClient, WordPressApiError } from "../build/wordpress/client.js";

/** Jelly Core 当前更新协议使用的固定 HMAC 密钥。 */
const JELLY_CORE_REST_SECRET = "jellydai-password";

/** 父文章随首次二进制上传提交，不为关联文章追加请求，并在读取文件前拒绝无效 ID。 */
test("WordPressClient sets post in the initial media upload without extra requests", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "wp-api-media-parent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "photo.webp");
  await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).webp().toFile(filePath);
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com", username: "admin", appPassword: "secret",
    /** 回显首次上传传入的父文章，记录请求次数和二进制请求体。 */
    async fetchImpl(url, init) {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 5, post: Number(new URL(url).searchParams.get("post")) }), {
        status: 201, headers: { "content-type": "application/json" }
      });
    }
  });
  for (const post of [42, 0, undefined]) {
    const before = calls.length;
    const result = await client.uploadMediaFromFile(filePath, { post });
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).url, `https://example.com/wp-json/wp/v2/media${post === undefined ? "" : `?post=${post}`}`);
    assert.equal(calls.at(-1).init.method, "POST");
    assert.ok(Buffer.isBuffer(calls.at(-1).init.body));
    assert.equal(result.post, post ?? 0);
  }
  for (const post of [-1, 1.5, "42", null, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(() => client.uploadMediaFromFile("missing.webp", { post }), /non-negative safe integer/);
  }
  assert.equal(calls.length, 3);
});

/** 验证上传时分配分类、清空分类及服务端忽略分类时清理附件的完整请求链。 */
test("WordPressClient uploads with verified media categories and rolls back ignored assignments", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "wp-api-media-category-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "photo.webp");
  await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).webp().toFile(filePath);
  for (const assigned of [[3, 2], [], undefined, [2]]) {
    const requested = assigned?.length === 0 ? [] : [2, 3];
    const calls = [];
    const client = new WordPressClient({
      baseUrl: "https://example.com", username: "admin", appPassword: "secret",
      /** 模拟上传、分类写入和失败后的清理请求。 */
      async fetchImpl(url, init) {
        calls.push({ url, init });
        const data = calls.length === 1 ? { id: 55 }
          : init.method === "DELETE" ? { deleted: true } : { id: 55, media_category: assigned };
        return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    if (assigned === undefined || assigned.length === 1) {
      await assert.rejects(() => client.uploadMediaFromFile(filePath, { categories: requested }), /not assigned/);
      assert.equal(calls[2].init.method, "DELETE");
      assert.equal(calls[2].url, "https://example.com/wp-json/wp/v2/media/55?force=true");
    } else {
      const result = await client.uploadMediaFromFile(filePath, { categories: requested });
      assert.deepEqual(result.media_category, assigned);
      assert.equal(calls.length, 2);
    }
    assert.deepEqual(JSON.parse(calls[1].init.body), { media_category: requested });
    await assert.rejects(() => client.uploadMediaFromFile(filePath, { categories: [0] }), /positive integer/);
  }
});

/** 校验 Jelly Core 请求头确实绑定了方法、路由、时间戳、Nonce 与原始请求体。 */
function assertJellySignature(init, route, corePassword = JELLY_CORE_REST_SECRET) {
  const timestamp = init.headers["X-Jelly-Timestamp"];
  const nonce = init.headers["X-Jelly-Nonce"];
  const bodyHash = createHash("sha256").update(init.body).digest("hex");
  const payload = [init.method, route, timestamp, nonce, bodyHash].join("\n");
  assert.match(timestamp, /^\d+$/);
  assert.match(nonce, /^[A-Za-z0-9_-]{8,128}$/);
  assert.equal(
    init.headers["X-Jelly-Signature"],
    createHmac("sha256", corePassword).update(payload).digest("hex")
  );
}

test("WordPressClient sends Application Password auth and preserves pagination headers", async () => {
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com/",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify([{ id: 10, title: { rendered: "Hello" } }]), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-wp-total": "25",
          "x-wp-totalpages": "3"
        }
      });
    }
  });

  const result = await client.list("posts", { search: "hello", page: 2, per_page: 10 });

  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://example.com/wp-json/wp/v2/posts?search=hello&page=2&per_page=10"
  );
  assert.equal(calls[0].init.headers.Authorization, "Basic YWRtaW46c2VjcmV0");
  assert.deepEqual(result.pagination, { total: 25, totalPages: 3 });
  assert.equal(result.items[0].id, 10);
});

test("WordPressClient does not allow custom headers to replace its credentials", async () => {
  let sentHeaders;
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (_url, init) => {
      sentHeaders = init.headers;
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  await client.requestApiPath("custom/v1/check", {
    body: { check: true },
    headers: {
      authorization: "Bearer attacker-controlled",
      accept: "text/plain",
      "content-type": "text/plain"
    }
  });

  assert.equal(sentHeaders.Authorization, "Basic YWRtaW46c2VjcmV0");
  assert.equal(sentHeaders.Accept, "application/json");
  assert.equal(sentHeaders["Content-Type"], "application/json");
  assert.equal(sentHeaders.authorization, undefined);
});

test("WordPressClient surfaces WordPress API errors with status and code", async () => {
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          code: "rest_forbidden",
          message: "Sorry, you are not allowed to do that.",
          data: { status: 401 }
        }),
        {
          status: 401,
          headers: { "content-type": "application/json" }
        }
      )
  });

  await assert.rejects(
    () => client.get("posts", 1),
    (error) => {
      assert.ok(error instanceof WordPressApiError);
      assert.equal(error.status, 401);
      assert.equal(error.code, "rest_forbidden");
      assert.match(error.message, /Sorry, you are not allowed/);
      return true;
    }
  );
});

test("WordPressClient surfaces fetch errors with request context and cause details", async () => {
  const fetchError = new TypeError("fetch failed", {
    cause: Object.assign(new Error("self-signed certificate"), {
      code: "DEPTH_ZERO_SELF_SIGNED_CERT"
    })
  });

  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async () => {
      throw fetchError;
    }
  });

  await assert.rejects(
    () => client.get("posts", 42),
    (error) => {
      assert.equal(error.name, "WordPressNetworkError");
      assert.match(error.message, /GET https:\/\/example\.com\/wp-json\/wp\/v2\/posts\/42/);
      assert.match(error.message, /fetch failed/);
      assert.match(error.message, /DEPTH_ZERO_SELF_SIGNED_CERT/);
      assert.match(error.message, /self-signed certificate/);
      return true;
    }
  );
});

/** 非字符串底层错误码必须被安全格式化，不能在报告网络错误时再次抛出异常。 */
test("WordPressClient safely formats non-string network error codes", async () => {
  const fetchError = new TypeError("fetch failed", {
    cause: { message: "socket closed", code: -104 }
  });
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    /** 始终抛出带数字错误码的模拟网络故障。 */
    fetchImpl: async () => {
      throw fetchError;
    }
  });

  await assert.rejects(
    () => client.update("posts", 42, { title: "Updated" }),
    (error) => {
      assert.equal(error.name, "WordPressNetworkError");
      assert.match(error.message, /Reason: fetch failed/);
      assert.match(error.message, /Code: -104/);
      assert.match(error.message, /Cause: socket closed/);
      return true;
    }
  );
});

test("WordPressClient list performs exactly one paginated request", async () => {
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url) => {
      calls.push(url);

      if (url === "https://example.com/wp-json/wp/v2/posts?per_page=100&page=1") {
        return new Response(JSON.stringify([{ id: 1 }, { id: 2 }]), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-wp-total": "3",
            "x-wp-totalpages": "2"
          }
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const result = await client.list("posts", { per_page: 100, page: 1 });

  assert.deepEqual(calls, ["https://example.com/wp-json/wp/v2/posts?per_page=100&page=1"]);
  assert.deepEqual(result.items, [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(result.pagination, { total: 3, totalPages: 2 });
});

test("WordPressClient uploads a local image file to the media endpoint", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wp-api-media-"));
  const filePath = path.join(tempDir, "hero image.png");
  const bytes = await sharp({
    create: {
      width: 64,
      height: 32,
      channels: 4,
      background: { r: 20, g: 80, b: 160, alpha: 0.5 }
    }
  }).png().toBuffer();
  const calls = [];
  await writeFile(filePath, bytes);

  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 33, source_url: "https://example.com/hero-image.webp" }), {
        status: 201,
        headers: { "content-type": "application/json" }
      });
    }
  });

  const result = await client.uploadMediaFromFile(filePath);

  assert.equal(result.id, 33);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.com/wp-json/wp/v2/media");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Basic YWRtaW46c2VjcmV0");
  assert.equal(calls[0].init.headers.Accept, "application/json");
  assert.equal(calls[0].init.headers["Content-Type"], "image/webp");
  assert.equal(calls[0].init.headers["Content-Disposition"], 'attachment; filename="hero image.webp"');
  const uploadedBytes = Buffer.from(calls[0].init.body);
  const uploadedMetadata = await sharp(uploadedBytes).metadata();
  assert.equal(uploadedMetadata.format, "webp");
  assert.equal(uploadedMetadata.width, 64);
  assert.equal(uploadedMetadata.height, 32);
  assert.equal(uploadedMetadata.hasAlpha, true);

  await rm(tempDir, { recursive: true, force: true });
});

test("WordPressClient updates media metadata after uploading when provided", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wp-api-media-"));
  const filePath = path.join(tempDir, "photo.jpg");
  const calls = [];
  await sharp({
    create: {
      width: 32,
      height: 16,
      channels: 3,
      background: { r: 180, g: 120, b: 60 }
    }
  }).jpeg().toFile(filePath);

  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ id: 44, source_url: "https://example.com/photo.jpg" }), {
          status: 201,
          headers: { "content-type": "application/json" }
        });
      }

      return new Response(JSON.stringify({ id: 44, title: { rendered: "Hero" }, alt_text: "Alt" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  const result = await client.uploadMediaFromFile(filePath, {
    title: "Hero",
    altText: "Alt",
    caption: "Caption",
    description: "Description"
  });

  assert.equal(result.id, 44);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.headers["Content-Type"], "image/webp");
  assert.equal(calls[0].init.headers["Content-Disposition"], 'attachment; filename="photo.webp"');
  assert.equal(calls[1].url, "https://example.com/wp-json/wp/v2/media/44");
  assert.equal(calls[1].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    title: "Hero",
    alt_text: "Alt",
    caption: "Caption",
    description: "Description"
  });

  await rm(tempDir, { recursive: true, force: true });
});

test("WordPressClient accepts a successful empty JSON response", async () => {
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async () => new Response("", {
      status: 200,
      headers: { "content-type": "application/json" }
    })
  });

  const result = await client.requestApiPath("elementor/v1/cache", { method: "DELETE" });

  assert.equal(result.data, null);
});

test("WordPressClient signs a Jelly Core plugin update with the exact JSON body", async () => {
  const calls = [];
  const corePassword = "site-specific-core-password";
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    corePassword,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ success: true, action: "updated" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  await client.jellyCorePluginInstall("jelly-form", "https://example.com/jelly-form.zip");

  assert.equal(calls[0].url, "https://example.com/wp-json/jelly-core/v1/plugins/update");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    plugin_name: "jelly-form",
    package_url: "https://example.com/jelly-form.zip"
  });
  assertJellySignature(calls[0].init, "/jelly-core/v1/plugins/update", corePassword);
});

test("WordPressClient pushes a local theme zip directly to jelly-core", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wp-api-theme-"));
  const filePath = path.join(tempDir, "jelly-theme.zip");
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const calls = [];
  await writeFile(filePath, bytes);

  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        success: true,
        action: "installed",
        theme_name: "Jelly Theme",
        theme_slug: "jelly-theme",
        theme_version: "1.0.0",
        is_active: false
      }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  const result = await client.uploadThemeFromFile(filePath);

  assert.equal(result.theme_slug, "jelly-theme");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.com/wp-json/jelly-core/v1/themes/install");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["Content-Type"], "application/zip");
  assert.equal(calls[0].init.headers["X-Jelly-Theme-Slug"], "jelly-theme");
  assertJellySignature(calls[0].init, "/jelly-core/v1/themes/install");
  assert.deepEqual(Buffer.from(calls[0].init.body), bytes);

  await rm(tempDir, { recursive: true, force: true });
});

test("WordPressClient activates a theme through jelly-core", async () => {
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        success: true,
        action: "activated",
        theme_slug: "jelly-theme",
        is_active: true
      }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  const result = await client.updateThemeStatus("jelly-theme", "active");

  assert.equal(result.is_active, true);
  assert.equal(calls[0].url, "https://example.com/wp-json/jelly-core/v1/themes/jelly-theme/status");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), { status: "active" });
  assertJellySignature(calls[0].init, "/jelly-core/v1/themes/jelly-theme/status");
});

test("WordPressClient deactivates a theme by sending a replacement theme", async () => {
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        success: true,
        action: "deactivated",
        theme_slug: "jelly-theme",
        active_theme_slug: "twentytwentyfive",
        is_active: false
      }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  const result = await client.updateThemeStatus("jelly-theme", "inactive", "twentytwentyfive");

  assert.equal(result.is_active, false);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    status: "inactive",
    replacement_theme: "twentytwentyfive"
  });
});

test("WordPressClient accepts HTTP and HTTPS base URLs while rejecting unsafe URL components", () => {
  const httpClient = new WordPressClient({
    baseUrl: "http://example.com/wordpress/",
    username: "admin",
    appPassword: "secret"
  });
  assert.equal(httpClient.baseUrl, "http://example.com/wordpress");
  assert.throws(
    () => new WordPressClient({ baseUrl: "ftp://example.com", username: "admin", appPassword: "secret" }),
    /must use HTTP or HTTPS/
  );
  assert.throws(
    () => new WordPressClient({
      baseUrl: "https://admin:secret@example.com",
      username: "admin",
      appPassword: "secret"
    }),
    /embedded credentials/
  );
  assert.throws(
    () => new WordPressClient({
      baseUrl: "https://example.com?redirect=evil#fragment",
      username: "admin",
      appPassword: "secret"
    }),
    /query string or fragment/
  );

  const loopbackClient = new WordPressClient({
    baseUrl: "http://127.0.0.1:8080/wordpress/",
    username: "admin",
    appPassword: "secret"
  });
  assert.equal(loopbackClient.baseUrl, "http://127.0.0.1:8080/wordpress");
});

test("WordPressClient rejects API paths that escape the wp-json root after URL normalization", async () => {
  let fetchCalled = false;
  const client = new WordPressClient({
    baseUrl: "https://example.com/wordpress",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error("Unexpected fetch");
    }
  });

  await assert.rejects(
    () => client.requestApiPath("%2e%2e/admin"),
    /remain inside the wp-json root/
  );
  assert.equal(fetchCalled, false);
});

test("WordPressClient rejects authenticated redirects without forwarding credentials", async () => {
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(null, {
        status: 302,
        headers: { location: "https://attacker.example/collect" }
      });
    }
  });

  await assert.rejects(
    () => client.get("posts", 1),
    (error) => {
      assert.ok(error instanceof WordPressApiError);
      assert.equal(error.code, "unsafe_redirect");
      return true;
    }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(calls[0].init.headers.Authorization, "Basic YWRtaW46c2VjcmV0");
});

test("WordPressClient applies a request timeout signal and limits response bodies", async () => {
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    requestTimeoutMs: 1234,
    maxResponseBytes: 4,
    fetchImpl: async (_url, init) => {
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(init.redirect, "manual");
      return new Response("12345", {
        status: 200,
        headers: { "content-type": "text/plain" }
      });
    }
  });

  assert.equal(client.requestTimeoutMs, 1234);
  await assert.rejects(() => client.request("posts"), /maximum allowed size of 4 bytes/);
  const overridden = await client.request("posts", { maxResponseBytes: 5 });
  assert.equal(overridden.data, "12345");
});

test("WordPressClient rejects invalid pagination headers", async () => {
  const invalidClient = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async () => new Response("[]", {
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-wp-totalpages": "Infinity"
      }
    })
  });
  await assert.rejects(() => invalidClient.list("posts", { per_page: 100 }), /invalid X-WP-TotalPages/);
});

test("WordPressClient rejects non-bitmap media extensions even with an explicit content type", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wp-api-media-boundary-"));
  const svgPath = path.join(tempDir, "payload.svg");
  const pngPath = path.join(tempDir, "payload.png");
  await writeFile(svgPath, "<svg onload=alert(1)></svg>");
  await writeFile(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  let fetchCalled = false;
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error("Unexpected fetch");
    }
  });

  try {
    await assert.rejects(
      () => client.uploadMediaFromFile(svgPath, { contentType: "image/png" }),
      /bitmap extensions/
    );
    await assert.rejects(
      () => client.uploadMediaFromFile(pngPath, { contentType: "image/svg+xml" }),
      /supported bitmap image MIME type/
    );
    assert.equal(fetchCalled, false);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("WordPressClient enforces local media and plugin package size and ZIP boundaries", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wp-api-file-boundary-"));
  const imagePath = path.join(tempDir, "large.png");
  const pluginTextPath = path.join(tempDir, "plugin.txt");
  const fakeZipPath = path.join(tempDir, "plugin.zip");
  await writeFile(imagePath, Buffer.alloc(5));
  await writeFile(pluginTextPath, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  await writeFile(fakeZipPath, "not a zip");
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    maxMediaFileBytes: 4,
    fetchImpl: async () => {
      throw new Error("Unexpected fetch");
    }
  });

  try {
    await assert.rejects(() => client.uploadMediaFromFile(imagePath), /maximum allowed size of 4 bytes/);
    await assert.rejects(() => client.uploadPluginFromFile(pluginTextPath), /must be a \.zip file/);
    await assert.rejects(() => client.uploadPluginFromFile(fakeZipPath), /not a valid ZIP file/);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("WordPressClient removes an uploaded attachment when metadata update fails", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wp-api-media-cleanup-"));
  const imagePath = path.join(tempDir, "photo.jpg");
  await sharp({
    create: {
      width: 32,
      height: 16,
      channels: 3,
      background: { r: 90, g: 120, b: 150 }
    }
  }).jpeg().toFile(imagePath);
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ id: 55 }), {
          status: 201,
          headers: { "content-type": "application/json" }
        });
      }
      if (calls.length === 2) {
        return new Response(JSON.stringify({ code: "metadata_failed", message: "Metadata failed" }), {
          status: 500,
          headers: { "content-type": "application/json" }
        });
      }
      return new Response(JSON.stringify({ deleted: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  try {
    await assert.rejects(
      () => client.uploadMediaFromFile(imagePath, { title: "Photo" }),
      (error) => {
        assert.ok(error instanceof WordPressApiError);
        assert.equal(error.code, "metadata_failed");
        return true;
      }
    );
    assert.equal(calls.length, 3);
    assert.equal(calls[2].url, "https://example.com/wp-json/wp/v2/media/55?force=true");
    assert.equal(calls[2].init.method, "DELETE");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("WordPressClient requires HTTPS and public DNS for remote plugin downloads", async () => {
  let fetchCalled = false;
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    remoteHostnameResolver: async () => [{ address: "127.0.0.1", family: 4 }],
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error("Unexpected fetch");
    }
  });

  await assert.rejects(() => client.installPluginFromUrl("http://downloads.example/plugin.zip"), /must use HTTPS/);
  await assert.rejects(() => client.installPluginFromUrl("https://127.0.0.1/plugin.zip"), /private network address/);
  await assert.rejects(() => client.installPluginFromUrl("https://downloads.example/plugin.zip"), /non-public address/);
  assert.equal(fetchCalled, false);
});

test("WordPressClient validates every remote plugin redirect and limits downloaded bytes", async () => {
  const resolvedHosts = [];
  const calls = [];
  const client = new WordPressClient({
    baseUrl: "https://example.com",
    username: "admin",
    appPassword: "secret",
    maxPackageFileBytes: 4,
    remoteHostnameResolver: async (hostname) => {
      resolvedHosts.push(hostname);
      return [{ address: "93.184.216.34", family: 4 }];
    },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example/plugin.zip" }
        });
      }
      return new Response(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]), {
        status: 200,
        headers: { "content-type": "application/zip" }
      });
    }
  });

  await assert.rejects(
    () => client.installPluginFromUrl("https://downloads.example/plugin.zip"),
    /maximum allowed size of 4 bytes/
  );
  assert.deepEqual(resolvedHosts, ["downloads.example", "cdn.example"]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(calls[1].init.headers.Authorization, undefined);
});

