# 开发与发布

本文件仅供源码开发者使用，不随使用端安装包分发。

## 本地开发

源码开发先执行 `npm install`，再执行 `npm run build`。可通过 `node build/bin/wp-api-agent.js install codex --dry-run` 验证配置脚本。配置读写回归测试使用 `npm run test:agent`。

```bash
npm run typecheck
npm run test:core
npm run test:features
npm run build
npm pack --dry-run
```

项目只保留根目录 `tsconfig.json`，统一覆盖服务端、配置前端和测试。构建产物统一位于 `build`，测试运行器使用 `build/src/tests`。

`src/core` 仅提供 `WordPressClient.request` 与 `batch` 通信接口。业务模块从 `src/core/index.ts` 导入公共契约，显式指定相对于 `wp-json/` 的路径；文件处理、分页遍历、上传准备和 Chufan 签名由 features 负责。

分页资源缺少 `X-WP-Total` 或 `X-WP-TotalPages` 时会返回明确错误，避免错误的零总数；原生插件和主题接口返回完整集合，可从数组计算总数。写入和批量操作默认不重试。媒体元数据设置失败时会尝试清理附件，并在错误中说明附件 ID 与清理状态。

程序内调用使用 `resolveWordPressConnection` 获得 `{ client, siteUrl, chufanPassword }`；MCP 测试注入点为 `resolveConnectionImpl`。直接调用 Elementor 远端工作流时通过 options 传入实际 `siteUrl`，调用 Chufan 软件包操作时显式传入共享密码。外部 MCP 工具参数保持不变。

询盘仅使用当前 Jelly Inquiry 的 `jelly-inquiry/v1/inquiries` 接口，要求插件已激活且应用密码用户具有 `manage_options` 权限；不回退到 Jelly Form。

Chufan 软件包操作使用当前插件实际提供的 `chufan/v1` 接口及 HMAC 签名。激活检测只接受 WordPress 原生 REST 返回的 `plugin: "chufan/chufan"`，不接受目录别名、`.php` 路径或 `slug` 替代字段。

Jelly Catalog 产品 SKU 仅写入 `_product_sku`，分类 CTA 标题仅写入 `category_cta_title`。单条写入、metaFile 和批量导入均拒绝旧字段 `product_sku`、`category_cta_button_text` 及已移除的 `category_inherit_parent_content`；分类内容仅取当前分类。资源 JSON 导出会排除对应旧字段，不把旧值转换为新字段，其余规范字段及动态字段保留。

配置页面前后端直接位于 `app`，前端使用 Vite、TypeScript、Tailwind CSS 和 daisyUI。运行开发服务器：

```bash
npm run dev:app
```

该命令会同步启动配置后端和 Vite 前端，自动配置 `/api` 开发代理，并打开携带一次性配置令牌的页面。

启动构建后的配置应用：

```bash
npm run start:app
```

已配置连接的站点可执行只读实测（先构建服务端）：`node scripts/test-live-context.mjs <hostname>`。脚本只允许目标站点的 GET 请求，对比完整、概览和精确字段结果，统计上游及结构化结果字节数；报告写入 `.wp-api-results`，不保存正文或凭据。空集合不代表验证了有数据时的行为；动态渲染 HTML 不适合作为跨请求逐字一致性的依据，编辑内容以 `context: "edit"` 下的 `content.raw` 校验。

新增或修改函数、属性和类时，需要提供完整的中文注释。

源码主要位于：

- `app`：配置页面前端与本地配置服务
- `bin`：命令行入口
- `src/mcp`：MCP 服务、工具路由与结果呈现
- `src/connections`：加密 JSON 账号存储、WordPress 连接装配及通信诊断
- `src/config`：用户目录定位与运行参数校验
- `src/core`：通用 WordPress 通信、认证、响应解析和错误
- `src/features`：资源、菜单、SEO、媒体、插件及 Elementor 等业务能力
- `src/features/support`：共享文件、分页、响应映射支持
- `src/tests`：core 与业务回归测试


## 发布包验收

```bash
npm run test:agent
npm run test:core
npm run test:features
npm pack
```

发布包仅包含运行时 JS、配置页静态资源和 README；不包含源码、测试、Vite 配置、开发说明或仓库 `.env`。在独立目录安装 `.tgz` 后验证 `wp-api-config`、`wp-api-agent codex --dry-run` 和 MCP 握手。

开发与使用端均直接管理 JSON 账号，无数据库及环境文件。开发页面使用 `npm run dev:app`，构建后使用 `npm run start:app`。指定隔离目录可执行 `node build/bin/wp-api-config.js --account-directory <目录>`；Agent 配置也要指定同一目录。

## 账号文件

`accounts.json` 使用严格版本结构 `{ version: 1, accounts: [...] }`。每条记录保存 `name`、`siteUrl`、`username`、`app_password`、`chufan_password`。两项密码为 AES-256-GCM 的 `{ nonce, tag, ciphertext }`，以十六进制编码；每次加密生成独立随机 nonce，认证数据绑定账号名和字段名。密钥为独立 `accounts.key` 中的 32 个随机字节。不支持旧配置、旧参数或数据迁移。

读取摘要不解密；内部取用账号才解密。密钥损坏或丢失、账号 JSON 格式错误时失败，不静默覆盖。写入使用同目录临时文件与原子替换；跨进程读写用排他 `accounts.lock`。异常退出遗留锁时，确认所有相关进程停止后才能移除锁文件。

文件创建使用限制性权限（目录 0700、文件 0600）；Windows 实际访问保护取决于用户目录 ACL。文件与密钥同时泄露时加密不能保护密码，不应将它们放入共享目录或提交到仓库。

## MCP 运行参数

通过 `wp-api --help` 查看参数。可设置 `--cwd`、`--account-directory`、可重复的 `--allowed-root`、`--tool-groups`、`--metadata-ttl-ms`、`--max-elementor-bytes`、`--request-timeout-ms`、`--retry-attempts`、`--retry-delay-ms` 和 `--diagnostics`。不读取旧的 WP_API_* 环境变量或 `.env`。Agent 生成的配置记录账号目录及工作目录，其他参数可按需要添加到客户端的参数数组。
