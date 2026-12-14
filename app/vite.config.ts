import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import {
  defineConfig,
  type ConfigEnv,
  type Plugin,
  type ProxyOptions,
  type UserConfig,
  type ViteDevServer,
} from "vite";
import { startConfigServer, type ConfigServerHandle } from "./server.js";

/** 根据配置服务地址生成开发服务器的配置 API 代理。 */
function createApiProxy(target: string): Record<string, string | ProxyOptions> {
  return {
    "/api": {
      target,
      changeOrigin: true,
      configure(proxy) {
        proxy.on("proxyReq", (proxyRequest) => proxyRequest.setHeader("Origin", target));
      },
    },
  };
}

/** 创建负责展示开发地址并在 Vite 退出时关闭配置后端的插件。 */
function createDevelopmentBackendPlugin(service: ConfigServerHandle): Plugin {
  return {
    name: "wp-api-config-backend",
    /** 在 Vite HTTP 服务启动后输出带令牌的前端地址，并绑定后端关闭流程。 */
    configureServer(viteServer: ViteDevServer) {
      const httpServer = viteServer.httpServer;
      httpServer?.once("listening", () => {
        const address = httpServer.address();
        if (!address || typeof address === "string") return;
        const tokenFragment = new URL(service.url).hash;
        process.stdout.write(`wp-api configuration UI: http://127.0.0.1:${address.port}/${tokenFragment}\n`);
      });
      httpServer?.once("close", () => {
        void service.close();
      });
    },
  };
}

/** 根据 Vite 命令创建配置页面构建设置，并在开发模式同步启动配置后端。 */
async function createViteConfig(environment: ConfigEnv): Promise<UserConfig> {
  const service = environment.command === "serve" ? await startConfigServer({ openBrowser: false }) : undefined;
  const tokenFragment = service ? new URL(service.url).hash : "";
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    plugins: [tailwindcss(), ...(service ? [createDevelopmentBackendPlugin(service)] : [])],
    publicDir: "public",
    server: {
      host: "127.0.0.1",
      open: service ? `/${tokenFragment}` : false,
      proxy: service ? createApiProxy(service.origin) : undefined,
    },
    build: {
      outDir: "../build/app/ui",
      emptyOutDir: true,
      sourcemap: false,
    },
  };
}

export default defineConfig(createViteConfig);
