import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type ProxyOptions } from "vite";

/** 根据可选环境变量生成开发服务器的配置 API 代理。 */
function createApiProxy(): Record<string, string | ProxyOptions> | undefined {
  const target = process.env.WP_API_CONFIG_API_ORIGIN?.trim();
  if (!target) return undefined;
  return {
    "/api": {
      target,
      changeOrigin: true,
      configure(proxy) {
        proxy.on("proxyReq", (proxyRequest) => proxyRequest.setHeader("Origin", target));
      }
    }
  };
}

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [tailwindcss()],
  publicDir: "public",
  server: {
    host: "127.0.0.1",
    proxy: createApiProxy()
  },
  build: {
    outDir: "../../build/config-ui",
    emptyOutDir: true,
    sourcemap: false
  }
});
