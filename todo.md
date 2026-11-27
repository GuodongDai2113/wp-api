# Core 通信层重构（本轮）

## 本轮范围

本轮修改只针对 `src/core`，目标是先得到边界清晰、可以独立测试的通信核心。

- 暂时不修改 MCP 工具、业务服务和连接管理代码；
- 不为了维持外部业务代码的现状而继续保留 core 内的旧接口；
- 清理过去的兼容字段、兼容方法、错误转换和重复请求实现；
- core 重构完成并稳定后，再单独制定业务层迁移计划；
- 本轮允许外部旧代码暂时出现类型或调用不兼容，不能因此污染新的 core 设计。

## 目标

将 `core` 收敛为可独立复用的 WordPress 通信层，只暴露少量、稳定的基础接口：

- 通过 `request()` 请求任意 `/wp-json/` 端点；
- 通过 `batch()` 请求 WordPress `/wp-json/batch/v1`；
- 由 core 统一处理认证、URL、请求构造、超时、重试、响应解析和错误归一化；
- 每个客户端实例绑定一份明确的站点配置，并支持同时创建多个站点实例；
- 将 `WordPressClient` 拆成轻量基础类，不再承载媒体、软件包或插件专用功能。

## 设计边界

### Core 负责

- HTTP 传输、Basic Authentication、超时和安全重定向策略；
- REST URL、查询参数、请求头和请求体的构造；
- JSON、原始请求体、分页响应和 WordPress 错误的解析；
- 单次请求和 WordPress 原生 batch 请求；
- 稳定的请求、响应、批量结果和错误类型。

### Core 不负责

- MySQL、配置文件或其他连接存储的读取；
- MCP 工具注册、结果展示和诊断统计；
- 本地文件读取、图片压缩、媒体分类、远程包下载、插件/主题安装等业务流程；
- Chufan、Jelly 插件的具体业务工作流；
- Resource、SEO、Menu、Elementor 等领域字段的转换和校验。

数据库或配置文件中的站点信息以后由连接层读取，再作为标准配置传给 core。按站点名称创建客户端属于后续连接层或工厂的职责，不放入本轮 core。

## WordPressClient 拆分原则

`WordPressClient` 仍然属于 core，但只作为基础通信门面存在，不再作为功能集合类。

### 保留在 WordPressClient

- 规范化后的站点地址和认证配置；
- `request()`；
- `batch()`；
- 与请求直接相关的默认超时、响应大小和重试配置；
- 对底层 transport、dispatcher 和 response parser 的组合。

### 从 WordPressClient 移除

- `list()`、`get()`、`create()`、`update()`、`delete()` 等业务语法糖；
- `requestApiPath()`、`requestApiPathWithRawBody()` 等重复或兼容入口；
- 媒体文件处理和 `uploadMediaFromFile()`；
- Chufan 签名、插件安装、主题安装和状态更新；
- 远程插件包下载、DNS 检查和 ZIP 文件校验；
- MCP 诊断记录及对 `features/*` 的任何依赖；
- `appPassword` 等旧字段别名和旧版异常适配。

被移除的功能本轮不迁移到业务层，只从 core 中清理。待 core 定型后，再在后续阶段由对应业务模块重新接入基础通信接口。

## 预期用法

本轮客户端直接接收标准连接配置，不读取数据库，也不根据站点名称解析配置：

```ts
const wp = new WordPressClient({
  baseUrl: "https://example.com",
  authentication: {
    username: "user",
    applicationPassword: "application-password"
  }
});

const result = await wp.request({
  method: "GET",
  path: "wp/v2/posts",
  query: { page: 1, per_page: 20 }
});

const results = await wp.batch([
  {
    id: "post-1",
    request: {
      method: "POST",
      path: "wp/v2/posts/1",
      body: { title: "新标题" }
    }
  }
]);
```

约定：`path` 始终相对于 `/wp-json/`，core 不自动添加 `wp/v2/`，也不识别具体业务命名空间。

## 改造计划

### 第一阶段：确定唯一公共契约

- [ ] 确定 `RestRequest`、`RestResponse`、`BatchRequestItem` 和 `BatchResult` 的最终结构；
- [ ] 统一 JSON 与原始请求体的发送方式；
- [ ] 统一分页、HTTP、WordPress、网络和超时错误；
- [ ] 明确读取请求的重试策略，写入请求默认不自动重试；
- [ ] 删除仅为旧客户端保留的字段别名、返回结构和错误类型；
- [ ] 为公共类型、函数、属性和类补充完整中文注释。

### 第二阶段：拆分 WordPressClient

- [ ] 明确 `WordPressClient` 是 core 对外的基础通信类；
- [ ] 合并或移除 `WordPressRestClient`，最终只保留一个公开客户端概念；
- [ ] 让 `WordPressClient` 只暴露 `request()` 和 `batch()`；
- [ ] 将请求构造、发送、解析和重试保留为内部可测试组件；
- [ ] 从客户端删除媒体、软件包、Chufan 和资源 CRUD 功能；
- [ ] 移除 core 对 `features/*` 和 `mcp/*` 的反向依赖；
- [ ] 删除旧客户端兼容层和两套请求逻辑，不保留过渡代理方法。

### 第三阶段：整理 core 内部结构

- [ ] 清理 `core/wordpress/rest` 中重复、空壳或仅转发的模块；
- [ ] 统一认证、URL、headers、query 和 body 的处理入口；
- [ ] 确保敏感认证头不能被请求级 headers 覆盖；
- [ ] 确保认证请求不自动跟随重定向；
- [ ] 让每个客户端实例完全独立，避免多站点之间共享可变配置；
- [ ] 仅导出业务调用真正需要的类、类型和错误。

### 第四阶段：仅验证 core

- [ ] 为 core 增加可以独立执行的测试命令；
- [ ] 覆盖 request、batch、认证、分页、超时、错误和安全重定向；
- [ ] 覆盖 JSON、二进制和空响应体；
- [ ] 覆盖两个客户端实例并行访问不同站点；
- [ ] 验证写入请求和 batch 不会发生不安全自动重试；
- [ ] 对 `src/core` 执行独立类型检查，避免以外部业务兼容作为本轮验收条件。

## 后续工作（不属于本轮）

core 完成后，再逐步修改外部代码：

1. 在连接层实现按名称异步创建客户端；
2. 让 Resource、Menu、SEO、Content 和 Inquiry 改用新的 `request()`；
3. 让媒体与软件包模块接管从客户端移除的功能流程；
4. 将批量分块及 `unknown/not_executed` 等业务执行状态迁出 MCP 支持代码；
5. 最后恢复整个项目的类型检查、构建和集成测试。

## 验收标准

- `WordPressClient` 是轻量基础类，仅公开核心通信能力；
- core 不导入 `features/*`、`mcp/*`、MySQL 或具体业务实现；
- core 内不存在旧版客户端兼容入口和重复请求链路；
- 多个客户端实例共用同一套实现，但站点配置相互隔离；
- `request()` 能访问任意 `/wp-json/` 命名空间；
- `batch()` 能稳定关联每个子请求及其结果，并正确表达部分失败；
- core 的类型检查和自动化测试通过；
- 本轮验收不要求 MCP 工具和现有业务代码保持兼容。
