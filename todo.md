# features 适配新版 core 的实施计划

## 目标与范围

以当前工作区的 `src/core` 为新版通信层，将 `src/features` 及必要的 MCP 调用方迁移到新契约，保持现有工具名称、输入参数、业务输出和文件格式稳定。这里的 core 指本项目 TypeScript 通信层，不是 WordPress 的 `jelly-core` 插件。已完成本计划的代码迁移、回归测试和完整构建，实施记录见文末。

约束：core 只负责请求、认证、传输、响应解析和通信错误；文件处理、资源 CRUD 编排、分页遍历、上传准备及插件业务规则留在 features 或共享支持层。新增或修改的函数、属性、类均需完整中文注释；不覆盖工作区已有修改。

## 迁移前检查结果（历史基线）

- 新版 `WordPressClient` 仅提供 `request(RestRequest)` 与 `batch(items, options)`，通过 `src/core/index.ts` 导出公共类型。
- features 仍引用旧版 `list/get/create/update/delete/requestApiPath`、上传方法、`baseUrl` 属性，以及 `Pagination/QueryParams/ListResult/UploadMediaOptions`。
- `src/core/files/*`、`src/core/utils/*` 已删除，但资源、SEO、菜单、Elementor 和结果存储仍依赖其中的文件与分页工具。
- `connections/registry.ts` 和 `mcp/router.ts` 仍使用旧构造选项；`mcp/support/wordpress.ts` 已部分接入新 batch，但分页错误判断仍依赖 `WordPressApiError`。
- 已执行 `npm run typecheck:src`，目前失败，错误包括上述接口缺失及其引发的类型推断问题。该结果作为迁移前基线，不表示新版 core 自身测试失败。

## 一、确定契约和公共依赖

- [x] 梳理各 feature 的公开输出、分页默认值、批量回执及文件格式，建立迁移前后对照；优先保留外部契约。
- [x] 统一从 `src/core/index.ts` 导入客户端、请求/响应类型和错误；不让业务代码依赖 transport/rest 内部实现。
- [x] 在 `src/features/support/` 建立必要的共享类型和轻量辅助函数；各 service 显式构造 `RestRequest`，不重新实现完整的旧客户端。
- [x] 将 `QueryParams` 替换为 `QueryParameters`；业务列表类型由 features 定义，以 `response.data` 映射 `items`。分别处理业务分页字段与 core 的 `ResponsePagination`，明确缺失总数或页数时的行为，禁止静默伪造总数为零。
- [x] 将 JSON 读取、大小限制、对象数组校验、原子写入等能力迁至 features 共享文件模块，更新 `results/storage/store.ts` 等引用；参考版本历史保留既有边界和覆盖策略。
- [x] 将 `compactObject`、动态分页遍历迁至共享支持模块，保留有效的 `false/0/空字符串`，验证集合缩减、空页、页数变化和终止条件。

旧接口与新契约对应关系：

| 旧用法 | 迁移方式 |
| --- | --- |
| `request(path, options)`、`requestApiPath(path, options)` | `request({ method, path, query, body, ... })`；调用方显式提供方法 |
| `list/get/create/update/delete` | service 构造对应请求，实体从 `response.data` 取出，列表另行映射分页 |
| 原生短路径 `posts`、`media` 等 | 显式使用 `wp/v2/...`；Jelly、Chufan 等保留各自 namespace |
| `username/appPassword` 构造选项 | `authentication: { username, applicationPassword }` |
| `fetchImpl` 构造选项 | `fetchImplementation` |
| `authentication: "none"` | 不传认证配置；公开请求可显式设置 `authenticated: false` |
| `WordPressApiError.code` | `WordPressError.wordpressCode`；HTTP 状态仍取 `status` |
| `client.baseUrl` | 显式传递规范化站点信息的业务上下文 |
| 文件上传方法 | feature 准备文件与请求体，再调用 `request` |

## 二、迁移连接创建与站点上下文

- [x] 修改 `src/features/connections/registry.ts`：映射 Basic 认证及 Fetch 注入；在上层解析 `src/config/environment.ts` 的配置，将超时与重试策略传入 `communication`。
- [x] 日志保留在调用方，不再传入不支持的 `logger` 构造选项；诊断输出不得包含凭据。
- [x] 统一站点地址规范化规则：评估从 core 公共入口导出已有 `normalizeBaseUrl`，避免复制实现或继续引用已移除的名称。保留同源子路径覆盖检查。
- [x] 为依赖站点标识的 Elementor 明确传递规范化 `siteUrl`，同步调整 registry、router 和 service 的签名，不读取客户端私有状态。
- [x] 将 Chufan 专用密码留在连接/插件业务上下文，按插件实际协议构建请求，不将其误作 WordPress 应用密码或注入通用 core。
- [x] 修改 `src/mcp/router.ts` 中公开 REST 探测客户端的创建方式，保留无认证、Fetch 注入及配置行为。

## 三、迁移查询与普通写入

- [x] `resources/service.ts`：迁移列表、计数、单条、增删改、全量导出；核实 `definitions.ts` 路径只添加一次 `wp/v2/`，保留 `_fields`、`context`、meta、删除模式和投影回执。
- [x] `seo/service.ts`：迁移列表、单条、导出与 meta 更新；保持 SEO 字段映射及批量 JSON 输入格式。
- [x] `menus/service.ts`：迁移菜单、位置和菜单项请求；保留层级、排序、归属校验以及批量操作顺序。
- [x] `content/service.ts`：迁移正文读取与更新，保留 `context=edit`、原始正文校验和链接替换行为。
- [x] `media/service.ts`：先迁移附件和 `media_category` CRUD；保留分类、父文章、空值清除与字段投影语义。
- [x] `inquiries/service.ts`：迁移 `jelly-form/v1/inquiries` 请求，检查原有数据包装，不因迁移擅自修改 namespace。
- [x] `rest-api/service.ts`：迁移 REST 根目录 GET 和路由 OPTIONS；保留路径校验、公开请求策略、缓存键及缓存内容格式。
- [x] `structure-catalog`、`connections/store` 等无直接通信变更模块以兼容性核对为主，避免扩大重构范围。

## 四、迁移批量执行与错误语义

- [x] 完成 `src/mcp/support/wordpress.ts` 的新契约适配：使用 `WordPressError.wordpressCode` 判断动态分页越界，避免误用通用 `code`。
- [x] 统一批量请求路径和查询参数，使用稳定唯一 ID 关联输入与结果；保留条数、单批字节数及累计字节数预检，核对大小计算与最终序列化一致。
- [x] 按 `BatchResultItem.state` 分支处理 `response.data` 或 `error`，保留部分成功和业务成功判定，不将 HTTP 成功直接等同于业务成功。
- [x] 保留业务层 `succeeded/failed/unknown/not_executed` 四种状态：整批传输失败不能当作全部确定失败；后续未发送分块保留未执行状态。
- [x] 明确 `BATCH_VALIDATION_ABORTED` 与异常/缺失响应的映射，避免因一个非 HTTP 子项错误丢弃其他已确认结果；默认继续使用当前 `validation: "normal"` 行为。
- [x] 批量请求固定 `retryAttempts: 0`；普通写操作保持默认零重试，不在 feature 外层增加自动重放。
- [x] 联动检查 `mcp/support/tool-error.ts`、`mutation-receipt.ts`、`diagnostics.ts` 与结果呈现，保持错误和回执契约。

## 五、迁移文件上传、插件管理与 Elementor

- [x] `media/service.ts`：由 feature 调用现有 `media/image.ts` 准备位图，完成文件大小、名称和类型校验，再通过原始字节或 `FormData` 请求上传；保留 JPEG/PNG 转 WebP 规则及元数据设置。
- [x] 上传时明确 `bodyFormat` 和 Content-Type；使用 `FormData` 时交由 Fetch 生成 multipart boundary。若元数据需后续写入，明确上传成功但元数据失败的回执，避免重复上传。
- [x] `packages/service.ts`：迁移插件/主题列表、单条和插件状态更新；将上传 ZIP、主题激活及 Chufan 认证编排放回 packages，保留 Chufan 激活检查与主题停用限制。
- [x] 实施插件专用请求前核对 `J:\JellyDai\plugins` 中相关插件源码，确认 namespace、方法、认证字段和 multipart 字段；本机实际缺失的插件以现有契约/可用源码核实，不凭名称猜测接口。
- [x] `elementor/service.ts`：迁移文档读取、保存与缓存清理；保留全量 JSON 编辑、源站点核验、文档校验、文件大小限制和错误回执。
- [x] `results/storage/store.ts`：接入新的共享文件工具，保留有界读取、元数据、锁及结果文件协议。

## 六、验证与验收

- [x] 补充 feature 层测试与必要测试入口，优先通过注入 Fetch 验证请求和业务输出；不在真实站点执行自动化写入验收。
- [x] 覆盖路径 namespace、子目录站点、数组查询参数、响应解包、分页头缺失及动态分页越界。
- [x] 覆盖连接认证、公开探测不携带凭据、跨源覆盖拒绝，以及 Elementor 源站点一致性。
- [x] 覆盖批量部分成功、整批超时、响应缺失、验证中止、分块限制及写入不重试。
- [x] 覆盖媒体二进制/表单上传、插件专用认证、元数据后续写入失败，以及文件导入导出和原子覆盖行为。
- [x] 依次执行 `npm run typecheck:core`、`npm run test:core`、`npm run typecheck:src` 和新增 feature 测试；通过后执行 `npm run build` 验证服务及配置应用集成。
- [x] 检索并清除失效 core 导入、旧构造参数和旧客户端方法调用；不通过 `any`、忽略类型错误或恢复废弃 API 绕过迁移。
- [x] 核对 README 和业务结构说明，仅在实际契约或使用方式变化时更新。

完成标准：features 与必要 MCP 调用方均使用新版公共 core 契约；原工具业务行为和输出保持兼容；类型检查、core/feature 测试及完整构建通过；新增代码具备完整中文注释。

建议实施顺序：公共依赖 → 连接与上下文 → 普通查询/写入 → 批量错误与回执 → 上传/插件/Elementor → 集成验收。每阶段记录改动文件、通过的检查和剩余问题，再勾选对应任务。

## 实施记录（2026-11-27）

| 阶段 | 主要改动 | 验证结果 |
| --- | --- | --- |
| 公共依赖 | 新增 features/support 的文件、分页、对象、响应映射和诊断模块；core 公共入口导出地址规范化与 batch 请求构建器 | 失效导入已清除；大小限制、排他发布、摘要保护和受管结果读取通过 |
| 连接与上下文 | registry 返回 client/siteUrl/chufanPassword；router 使用 resolveConnectionImpl；仅将通信字段传入 core，debug 留在上层 | Basic 认证、同源覆盖、公开请求无凭据、诊断字节及超时通过 |
| 普通业务 | resources、seo、menus、content、media、inquiries、rest-api 使用显式 request；业务层映射 data/pagination | 路径、查询、输出、清空值及写入不重试通过 |
| 批量执行 | 查询从 path 分离；按 core 最终编码计算字节数；保留四种执行状态、全局条目 ID 和已确认结果 | 部分成功、验证中止、损坏响应、正文超时、分块和累计字节预检通过 |
| 上传与 Elementor | 位图准备和 ZIP 安装移至 features；Chufan 按发送字节签名；Elementor 显式校验站点 | WebP、媒体清理、ZIP/JSON 签名、临时附件清理及完整文档工作流通过 |
| 应用集成 | app/server.ts 的连接测试与认证错误同步迁移；更新 README 和测试命令 | 配置应用本地 HTTP 冒烟测试 3 项通过；完整构建通过 |

最终检查：

- `npm run typecheck:core`：通过。
- `npm run test:core`：67 项通过，含原生 HTTP 与 multipart 边界测试。
- `npm run typecheck:src`：通过。
- `npm run test:features`：新增 31 项通过，使用注入 Fetch 和隔离临时文件。
- `npm run build`：服务与配置应用均构建成功；Vite 对依赖中的 use client 指令有非阻塞提示。
- 配置应用 `/api/test`：本地模拟 200/401/403 均通过，无真实 WordPress 写入。
- `git diff --check`：通过；features、MCP、app、bin 未再引用旧 core 文件或旧客户端方法。

实施决策和边界：

1. 分页资源缺少标准总数/页数头时明确报错；原生插件、主题完整数组可计算总数。外部 MCP 参数及正常响应形状保持不变。
2. 从 core 的 batch 构建器计算真实序列化大小；默认 normal 模式不发送 validation 字段，未重新实现协议序列化。
3. 图片使用原始字节上传；multipart 由现有 core 测试覆盖。元数据失败保留原有清理尝试，新增附件 ID 和清理状态说明。
4. 已核对本机 Chufan 的 update-rest-api.php：插件通过 package_url 安装，主题接收原始 ZIP，二者使用 v1 HMAC 签名。
5. 本机没有 jelly-form，现有 jelly-inquiry 源码提供 jelly-inquiry/v1；本次保留既有 jelly-form/v1/inquiries 契约。若目标站点已切换 Jelly Inquiry，需要独立进行插件 API 迁移。
6. 未修改 WordPress 插件，未提交或覆盖用户原有重构；没有执行真实站点写入验收。
