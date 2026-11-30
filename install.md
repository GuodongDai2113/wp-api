# wp-api 安装与 MCP 配置提示词

你需要在当前机器上安装并配置当前版本的 `wp-api` MCP 服务。请持续执行直到环境检查、项目构建、数据库配置、WordPress 连接和 MCP host 配置全部完成，并给出可核验的结果。

## 项目信息

- 项目目录：根据当前工作区确认，不要猜测。
- Node.js 最低版本：20.19。
- MCP 入口：`build/bin/wp-api-mcp.js`。
- 本地连接配置入口：`build/bin/wp-api-config.js` 或全局命令 `wp-api-config`。
- 数据库配置只从项目根目录 `.env` 读取，WordPress 连接只保存在 MySQL `users` 表中。

## 执行要求

1. 先阅读 `AGENTS.md`、`README.md`、`.env.example` 和 `package.json`，并检查 `git status --short`。
2. 不得在聊天、日志、补丁或最终报告中显示数据库密码、WordPress 用户名、Application Password 或 Chufan Password。
3. 缺少站点凭据时，启动仅监听 `127.0.0.1` 的配置页面，让用户在本机填写；不要要求用户在对话中发送密码。
4. 保留工作区已有改动，不使用破坏性 Git 命令。
5. 需要管理员权限、安装系统软件或修改宿主配置时，使用当前环境的授权流程。

## 安装与验证

确认 Node.js、npm、MySQL Server 和 MySQL 客户端可用，然后在项目根目录执行：

```powershell
npm ci
npm run typecheck
npm run test:core
npm run test:features
npm run build
```

任何命令失败时先定位并修复根因。构建完成后确认以下文件存在：

```text
build/bin/wp-api-mcp.js
build/bin/wp-api-config.js
```

## 数据库与连接

如果根目录没有 `.env`，从 `.env.example` 复制；已有文件只补充缺失项。数据库应使用独立账号和最小权限，至少允许目标数据库上的 `SELECT`、`INSERT`、`UPDATE`、`DELETE` 和 `CREATE`。

确认 `.env` 被 Git 忽略后，运行：

```powershell
node build/bin/wp-api-config.js
```

通过本地页面添加并测试 WordPress 连接。页面完成后关闭，不在报告中复制配置令牌或任何凭据。

## MCP host 配置

先定位当前 MCP host 的实际配置文件，修改前保留可恢复备份。以 Codex 为例：

```toml
[mcp_servers.wp_api]
command = "node"
args = ["S:/mcps/wp-api/build/bin/wp-api-mcp.js"]
cwd = "S:/mcps/wp-api"

[mcp_servers.wp_api.env]
WP_API_ALLOWED_LOCAL_ROOTS = "J:/JellyDai/plugins"
```

路径必须替换为已经核验存在的绝对路径。只授权确实需要读写的目录，不把数据库或站点凭据写入 MCP host 配置，也不要同时保留会重复启动的定义。

## 最终验证

重载 MCP host 后验证：

1. `wp_api` 服务启动时 STDIO 没有普通日志。
2. `wp_client_query` 只返回连接名称和站点地址。
3. `wp_schema_query` 可用。
4. 选择一个站点执行只读查询，确认认证、网络和 REST API 正常。
5. `git status --short` 中没有 `.env`、数据库备份或临时凭据文件。

最终报告只列出环境版本、项目路径、构建结果、数据库主机/端口/库名、MCP 配置路径、验证结果及未完成事项，不显示任何秘密值。
