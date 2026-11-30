# wp-api 安装、凭据迁移与 MCP 配置提示词

你需要在当前机器上安装并配置 `wp-api` MCP 服务。请持续执行直到环境、数据库、旧凭据迁移、项目构建和 MCP host 配置全部完成，并给出可核验的结果。不要只提供操作建议。

## 项目信息

- 项目目录：先根据当前工作区确认，不要凭空猜测；本机常见路径为 `S:\mcps\wp-api`。
- Node.js 最低版本：20.19。
- MCP 入口：`build/bin/wp-api-mcp.js`。
- 本地连接配置入口：`build/bin/wp-api-config.js` 或全局命令 `wp-api-config`。
- 当前版本只从项目根目录 `.env` 读取数据库配置，只把 WordPress 连接保存在 MySQL `users` 表中，不会自动读取或迁移旧凭据文件。

## 执行原则

1. 先阅读项目中的 `AGENTS.md`、`README.md`、`.env.example` 和 `package.json`，再执行安装。
2. 先检查，后安装；已有且版本符合要求的组件不要重复安装。
3. 不得在聊天、命令输出、日志、补丁、提交信息或最终报告中显示数据库密码、WordPress 用户名、Application Password、Chufan Password、加密密钥或解密后的完整配置。
4. 不要要求用户在对话中发送密码。缺少凭据时，启动仅监听 `127.0.0.1` 的 `wp-api-config` 页面，让用户在本机页面中填写。
5. 读取旧配置前先确认准确路径。不要为了找凭据递归扫描整块磁盘，也不要读取无关目录。
6. 迁移前不得删除、覆盖或移动旧文件。先备份数据库，完成导入、数量核对和连接测试后，再把旧文件保留为迁移备份；除非用户明确要求，否则不要删除备份。
7. 不得把数据库凭据或站点凭据写入 MCP host 配置。数据库凭据只放在项目根目录 `.env`，并确认 `.env` 已被 Git 忽略。
8. 编辑现有配置文件时保留其他 MCP 服务和用户设置，只新增或更新 `wp_api` 对应配置。修改前创建不含新增秘密的可恢复备份。
9. 需要管理员权限、安装系统软件或修改系统级配置时，使用当前环境的授权流程申请批准，不要绕过权限限制。
10. 如果工作区已有用户改动，保留这些改动，不要执行 `git reset --hard`、`git checkout --` 或其他破坏性清理。

## 第一阶段：检查系统与项目环境

先识别操作系统、Shell、CPU 架构、当前用户权限和项目绝对路径，然后检查：

- `node --version`，必须为 20.19 或更高版本。
- `npm --version`。
- MySQL Server 是否已安装、服务是否运行、版本和监听地址。
- MySQL 客户端是否可用。
- Git 是否可用。
- 项目中是否存在 `package-lock.json`、`node_modules`、`build`、`.env` 和 `.env.example`。
- `git status --short`，用于避免覆盖用户已有修改。
- 当前 MCP host 类型及其配置文件位置。优先从当前 Agent 所属宿主和已有配置判断，不要未经确认同时修改多个宿主。

只输出版本、状态、路径和缺失项，不输出任何环境变量值或配置文件中的密码。

如果 Node.js、npm 或 MySQL 缺失或版本不符合要求：

- 使用当前操作系统已有的可信包管理器安装稳定版本。
- Node.js 安装 20.19 或更高的 LTS 版本。
- MySQL 优先使用本机已有实例；没有实例时安装 MySQL 8，并确认服务可以本地连接。
- 不要擅自改用远程数据库、Docker 数据库或公共数据库。
- 安装完成后重新执行版本和服务状态检查。

## 第二阶段：安装并验证项目

进入项目根目录后执行：

```powershell
npm ci
npm run typecheck
npm run test:core
npm run test:features
npm run build
```

如果 `package-lock.json` 与依赖声明不一致，先说明原因，再使用 `npm install` 修复依赖；不要无理由改写 lockfile。任何命令失败时先定位根因并修复，不能跳过失败继续宣称安装成功。

构建完成后确认以下文件存在：

```text
build/bin/wp-api-mcp.js
build/bin/wp-api-config.js
```

## 第三阶段：配置 MySQL 与项目 `.env`

检查项目根目录 `.env`。如果不存在，从 `.env.example` 复制创建；如果已经存在，只补充缺失项，不覆盖有效配置。

必须确认以下配置有效：

```dotenv
WP_API_DB_HOST=127.0.0.1
WP_API_DB_PORT=3306
WP_API_DB_NAME=wp_api
WP_API_DB_USER=wp_api
WP_API_DB_PASSWORD="本机数据库密码"
```

数据库与账号处理要求：

- 优先复用已有的专用数据库和用户。
- 新建时使用独立数据库 `wp_api` 和最小权限用户，不要使用 root 作为长期运行账号。
- 当前程序启动时会执行 `CREATE TABLE IF NOT EXISTS users`，因此运行账号至少需要目标数据库上的 `SELECT`、`INSERT`、`UPDATE`、`DELETE` 和 `CREATE` 权限。
- `.env` 中的密码必须正确转义，不要把密码直接拼接进 Shell 命令；优先使用安全提示输入、客户端配置或参数化方式。
- 确认 `.gitignore` 会忽略 `.env`，并用 `git status --short` 验证它没有进入版本控制。

先测试数据库连接，再让程序初始化表结构。可以启动一次配置服务完成初始化，但不得在输出中打印连接串或密码。初始化后只检查表是否存在、列名是否正确和记录数量，不查询或显示密码列内容。

目标表结构为：

```text
users
  name
  domain
  wp_user
  app_password
  chufan_password
```

## 第四阶段：发现旧配置

按以下顺序检查已知位置和已有 MCP 配置引用。只报告“找到或未找到”、文件路径、格式类型和记录数量，不展示秘密字段：

1. 当前项目或旧项目中的 `config/config.json`、`db.json`、`.env`、`*.plaintext-backup`。
2. 用户目录默认旧凭据库：`%USERPROFILE%\.wp-api\vault.json` 和 `%USERPROFILE%\.wp-api\vault.key`。
3. `WP_API_CONFIG_DIR` 指向的旧目录，其中可能包含 `vault.json`、`vault.key`、`vault.mysql-backup.json` 或带 UUID 的同类备份。
4. `WP_API_DB_CONFIG` 指向的旧 `db.json`。
5. 当前 MCP host 配置中旧版 `wp-api` 的 `cwd`、启动参数和环境变量引用。

必须区分以下三类数据：

- `db.json`：通常只保存旧 MySQL 的 `host`、`port`、`database`、`user`、`password`，应迁移到根目录 `.env`。如果它指向的数据库已经包含有效 `users` 表，优先直接复用该数据库，不重复导入。
- `config/config.json` 或其他明文连接文件：可能包含 `name`、`siteUrl`、`username`、`appPassword`、`chufanPassword` 或旧字段别名，需要先在内存中严格校验和映射。
- `vault.json` 与 `vault.key`：旧版 AES-256-GCM 加密凭据库，二者必须配对。不得把密文误当明文，也不得在缺少密钥时猜测、破解或覆盖原文件。

如果没有发现旧配置，记录结果并直接进入“配置 WordPress 连接”。如果发现多个来源，先建立只包含来源路径、连接名称和站点域名的迁移清单；清单不得包含用户名或密码。

## 第五阶段：安全迁移旧账号密码

迁移前对目标数据库执行可恢复备份。备份文件放在用户确认的安全位置，文件名包含时间，最终报告只给出路径，不显示内容。

迁移规则：

1. 目标字段固定映射为 `name`、`domain`、`wp_user`、`app_password`、`chufan_password`。
2. `siteUrl` 写入 `domain`，`username` 写入 `wp_user`，`appPassword` 写入 `app_password`，`chufanPassword` 写入 `chufan_password`。
3. 站点地址必须是合法的 `http` 或 `https` URL，不得包含内嵌账号密码、查询串或 fragment。
4. `name`、站点地址、WordPress 用户名、Application Password 和 Chufan Password 都必须存在。缺少 Chufan Password 时不要伪造或用 Application Password 代替，应让用户通过本地配置页面补充。
5. 使用事务和参数化 SQL，禁止用字符串拼接秘密值。任一记录失败时回滚当前迁移，不留下半完成状态。
6. 目标数据库已有同名连接时不得静默覆盖。比较连接名称和站点地址等安全字段；存在冲突时保留数据库现有记录并请求用户决定。
7. 对旧加密凭据库，使用与旧版本一致的 AES-256-GCM 逻辑在本机内存中解密。可以从本仓库 Git 历史中的旧 `ConfigStore` 实现核对 `vault` 格式，但不得切换或覆盖当前工作树。临时迁移程序不得输出解密结果，完成后清除内存 Buffer，并删除不再需要的临时程序。
8. 如果当前执行环境无法安全解密或迁移，不要把文件内容发送到对话中；暂停自动迁移，启动本地配置页面，让用户逐项录入。

完成写入后执行三层验证：

- 数据库层：只核对总记录数、唯一连接名称以及密码字段是否为非空，不返回密码内容。
- 配置层：运行 `wp-api-config`，确认列表中的站点、用户名和两个“已设置”状态正确。
- WordPress 层：逐个执行连接测试，确认 Application Password 和权限有效。

所有验证通过后，将旧文件保留为只读迁移备份，或在原文件名后添加明确的 `.migrated-backup` 标记。移动或改名之前再次确认目标路径，不覆盖已有备份。不要自动删除 `vault.key`、旧配置或数据库备份。

## 第六阶段：配置 WordPress 连接

如果数据库中没有可用连接，或迁移记录缺少必要字段，运行：

```powershell
node build/bin/wp-api-config.js
```

让用户在自动打开的本地页面填写：

- 连接名称。
- WordPress 站点 URL。
- WordPress 用户名。
- WordPress Application Password。
- Chufan Password。

页面只应监听 `127.0.0.1`，使用带一次性 token 的地址，并在完成后关闭。不要复制 token 或密码到最终报告。保存前和保存后都执行连接测试。

## 第七阶段：配置 MCP host

先定位当前 MCP host 的实际配置文件。以 Codex 为例，通常是用户级 `~/.codex/config.toml` 或受信任项目中的 `.codex/config.toml`。修改前读取现有结构并创建备份，然后合并以下配置：

```toml
[mcp_servers.wp_api]
command = "node"
args = ["S:/mcps/wp-api/build/bin/wp-api-mcp.js"]
cwd = "S:/mcps/wp-api"

[mcp_servers.wp_api.env]
WP_API_ALLOWED_LOCAL_ROOTS = "J:/JellyDai/plugins"
```

必须按实际环境调整：

- `args` 和 `cwd` 使用已经核验存在的绝对路径。
- 如果 MCP host 启动时找不到 Node.js，使用已核验的 `node.exe` 绝对路径作为 `command`。
- Windows 路径优先使用正斜杠，避免 TOML 反斜杠转义错误。
- `WP_API_ALLOWED_LOCAL_ROOTS` 只加入确实需要读写的目录。Windows 多目录使用分号分隔，不要授权整个磁盘或用户主目录。
- `J:/JellyDai/plugins` 应加入允许目录，便于管理用户开发的 WordPress 插件。
- 如需增加站点内容目录，先确认准确路径，再追加到允许目录。
- 除非用户明确要求限制工具，否则不要随意设置 `WP_API_TOOL_GROUPS`。
- 删除旧 MCP 配置中直接保存的 WordPress 用户名、Application Password、Chufan Password、旧 `WP_API_CONFIG_DIR` 和旧 `WP_API_DB_CONFIG`；删除前确保数据库迁移及连接测试已经成功，并保留安全备份。

如果当前宿主不是 Codex，按照该宿主支持的格式配置同一个命令、参数、工作目录和环境变量，不要同时保留两个会重复启动的 `wp_api` 定义。

## 第八阶段：最终验证

完成 MCP 配置后，按宿主要求重载配置或重启 MCP host，然后验证：

1. `wp_api` 服务可以启动，STDIO 中没有混入普通日志。
2. 调用 `wp_client_query` 的 `list` 操作，只返回连接名称和站点地址，不返回凭据。
3. 对每个连接调用 `wp_client_query` 的 `get` 操作，确认目标正确。
4. 调用 `wp_schema_query`，确认基础工具可用。
5. 选择一个站点执行只读查询，确认 WordPress 认证、网络和 REST API 正常。
6. 如需验证本地文件权限，只在 `WP_API_ALLOWED_LOCAL_ROOTS` 内使用无敏感信息的测试文件，不执行安装、删除或远端写入。
7. 再次执行 `git status --short`，确认没有凭据、数据库备份、临时解密文件或 `.env` 被加入版本控制。

## 完成报告

最终只报告以下内容：

- 操作系统以及 Node.js、npm、MySQL 的版本和状态。
- 项目绝对路径、安装和构建结果。
- 使用的数据库主机、端口和数据库名；隐藏数据库用户名和密码。
- 发现的旧配置类型、来源路径、迁移记录数量、冲突数量和备份路径；隐藏全部秘密字段。
- MCP host 名称、实际配置文件路径和 `wp_api` 入口路径。
- 已完成的验证项及结果。
- 尚未完成的事项、明确阻塞原因，以及用户下一步只需执行的最小动作。

只有环境检查、依赖安装、数据库初始化、旧凭据处理、连接测试、MCP 配置和最终只读调用全部成功后，才能宣告任务完成。
