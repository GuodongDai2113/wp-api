# wp-api

`wp-api` 是一个通过 STDIO 运行的 WordPress MCP 服务，基于 WordPress 原生 REST API，并支持 Chufan、Jelly Core、Jelly Catalog、Jelly Editor、Jelly SEO 与 Jelly Form Inquiry。

项目提供内容与分类、经典菜单、SEO、链接、媒体、Elementor、插件/主题包和询盘管理能力。商品功能面向 Jelly Catalog，不支持 WooCommerce。

## 环境要求

- Node.js 20.9 或更高版本
- 已开启 REST API 的 WordPress 站点
- WordPress 用户及其 Application Password
- 与操作相匹配的 WordPress 权限
- 按需安装对应的 Jelly 插件；软件包管理功能依赖 Chufan

## 安装

```bash
npm install
npm run build
```

启动服务：

```bash
npm start
```

服务等待 MCP host 通过标准输入连接，不提供交互式终端。也可以执行 `npm link`，全局使用 `wp-api-mcp` 和 `wp-api-config`。

## 配置 MCP host

以 Codex 为例，在 `~/.codex/config.toml` 或受信任项目的 `.codex/config.toml` 中添加：

```toml
[mcp_servers.wp_api]
command = "node"
args = ["C:/absolute/path/to/wp-api/build/bin/wp-api-mcp.js"]
cwd = "C:/absolute/path/to/wp-api"

[mcp_servers.wp_api.env]
WP_API_ALLOWED_LOCAL_ROOTS = "C:/wordpress-content;D:/wordpress-packages"
```

使用其他 MCP host 时，配置同一个命令、参数、工作目录和环境变量即可。

## 配置 WordPress 连接

运行：

```bash
wp-api-config
```

命令会在 `127.0.0.1` 的随机端口打开临时配置页，用于添加、测试和删除连接。凭据默认保存在项目根目录 `db.json` 指定的 MySQL 数据库中，首次访问时会自动创建 `users` 表。复制 `db.example.json` 为 `db.json` 后填写连接参数；`db.json` 已被 Git 忽略，禁止提交。

首次切换到 MySQL 时，程序会把 `~/.wp-api/vault.json` 中的现有连接导入数据库，并把原文件保留为 `vault.mysql-backup.json`。只有需要继续使用旧版文件存储时才设置 `WP_API_CONFIG_DIR`。

不要通过对话传递用户名或 Application Password，也不要提交旧版明文配置、密钥或凭据备份。

## 主要能力

- Client：读取已保存的连接信息，不返回凭据。
- 结构查询：查看本地使用说明及站点实时 REST schema。
- 资源：管理文章、页面、Jelly Catalog 商品及其分类，使用统一 JSON 对象数组完成批量导入、导出和更新。
- 菜单：管理经典导航菜单、菜单项及主题位置。
- SEO 与链接：管理 Rank Math REST meta 和正文链接。
- 媒体：上传、压缩、查询和更新附件，并管理 Jelly Editor 媒体分类。
- Elementor：按 `pull → inspect → edit → push` 流程安全编辑本地页面文件。
- 软件包：查询、安装、更新和启用插件或主题，并在本地打包。
- Inquiry：查询询盘和更新 Jelly Form 相关设置。
- 大结果读取：超出内联限制的结果通过会话级引用按需读取。

具体工具参数及实时字段约束以 MCP 工具 schema、`wp_structure_get` 和 `wp_api_route` 的返回为准。

## 常用环境变量

| 变量 | 用途 |
| --- | --- |
| `WP_API_DB_CONFIG` | MySQL 配置文件路径；默认使用项目根目录的 `db.json` |
| `WP_API_CONFIG_DIR` | 兼容旧版文件存储的凭据目录；设置后不会使用 MySQL |
| `WP_API_ALLOWED_LOCAL_ROOTS` | 允许读写的本地根目录；Windows 使用分号分隔 |
| `WP_API_TOOL_GROUPS` | 按需启用工具组：`resources,menus,seo,media,elementor,packages,inquiry`；SEO 正文链接工具归入 `seo` |
| `WP_API_OUTPUT_MODE` | 工具输出模式 |
| `WP_API_METADATA_TTL_MS` | 公共 REST 元数据缓存时间 |
| `WP_API_RESULT_DIR` | 大结果文件目录 |
| `WP_API_RESULT_TTL_MS` | 大结果有效期 |
| `WP_API_RESULT_MAX_BYTES` | 大结果目录容量上限 |

不设置 `WP_API_TOOL_GROUPS` 时启用全部工具；空字符串只启用基础工具。

## 安全边界

- 生产环境应使用 HTTPS；认证请求不会跟随重定向。
- `siteUrl` 只能覆盖已保存站点同源的路径。
- 本地文件只能位于 MCP 工作目录或 `WP_API_ALLOWED_LOCAL_ROOTS` 中。
- 删除资源、附件、菜单和分类等操作需要显式确认对应的强制参数。
- 工具组只控制能力暴露范围，不能替代 WordPress 权限校验。
- MySQL 用户应限制为仅能访问 `wp_api.users`，并妥善保护数据库和 `db.json` 中的密码。
- 受管结果会按有效期和容量清理；用户导出文件及 Elementor 工作文件不参与清理。

## 开发

```bash
npm run typecheck:core
npm run test:core
npm run typecheck:src
npm run test:features
npm run build
npm pack --dry-run
```

`src/core` 仅提供 `WordPressClient.request` 与 `batch` 通信接口。业务模块从 `src/core/index.ts` 导入公共契约，显式指定相对于 `wp-json/` 的路径；文件处理、分页遍历、上传准备和 Chufan 签名由 features 负责。

分页资源缺少 `X-WP-Total` 或 `X-WP-TotalPages` 时会返回明确错误，避免错误的零总数；原生插件和主题接口返回完整集合，可从数组计算总数。写入和批量操作默认不重试。媒体元数据设置失败时会尝试清理附件，并在错误中说明附件 ID 与清理状态。

程序内调用使用 `resolveWordPressConnection` 获得 `{ client, siteUrl, chufanPassword }`；MCP 测试注入点为 `resolveConnectionImpl`。直接调用 Elementor 远端工作流时通过 options 传入实际 `siteUrl`，调用 Chufan 软件包操作时显式传入共享密码。外部 MCP 工具参数保持不变。

询价功能继续使用既有 `jelly-form/v1/inquiries` 契约；仅安装提供 `jelly-inquiry/v1` 的新版 Jelly Inquiry 时，需要另行迁移询价接口，本次 core 迁移不自动切换 namespace。

配置页面前后端直接位于 `app`，前端使用 Vite、TypeScript、Tailwind CSS 和 daisyUI。运行开发服务器：

```bash
npm run dev:app
```

该命令会同步启动配置后端和 Vite 前端，自动配置 `/api` 开发代理，并打开携带一次性配置令牌的页面。

启动构建后的配置应用：

```bash
npm run start:app
```

新增或修改函数、属性和类时，需要提供完整的中文注释。

源码主要位于：

- `app`：配置页面前端与本地配置服务
- `bin`：命令行入口
- `src/mcp`：MCP 服务、工具路由与结果呈现
- `src/core`：通用 WordPress 通信、认证、响应解析和错误
- `src/features`：资源、菜单、SEO、媒体、插件及 Elementor 等业务能力
- `src/features/support`：共享文件、分页、响应映射与诊断支持
- `src/tests`：core 与业务迁移回归测试

## License

[MIT](./LICENSE)
