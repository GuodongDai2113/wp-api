新的项目架构

src/
│
├── index.ts
├── server.ts
│
├── config/
│   ├── index.ts
│   ├── environment.ts
│   └── constants.ts

├── core/                          # 核心基础设施
│   ├── communication/
│   │   ├── client.ts              # 通信客户端统一入口
│   │   ├── request.ts             # 请求构建与规范化
│   │   ├── dispatcher.ts          # 请求分发
│   │   ├── response.ts            # 响应解析与规范化
│   │   ├── batch.ts               # 批量请求调度
│   │   ├── endpoint.ts            # API Endpoint 管理
│   │   ├── serializer.ts          # 请求数据序列化
│   │   └── index.ts
│   │
│   ├── transport/
│   │   ├── http.ts                # HTTP 底层传输
│   │   ├── authentication.ts      # 认证处理
│   │   ├── timeout.ts             # 超时控制
│   │   ├── retry.ts               # 重试机制
│   │   └── index.ts
│   │
│   ├── errors/
│   │   ├── base-error.ts
│   │   ├── network-error.ts
│   │   ├── http-error.ts
│   │   ├── wordpress-error.ts
│   │   ├── timeout-error.ts
│   │   └── index.ts
│   │
│   ├── types/
│   │   ├── request.ts
│   │   ├── response.ts
│   │   ├── batch.ts
│   │   ├── endpoint.ts
│   │   └── index.ts
│   │
│   └── utils/
│       ├── url.ts
│       ├── headers.ts
│       ├── query.ts
│       └── logger.ts

├── services/                      # 业务服务
│   ├── post/
│   │   ├── post.service.ts
│   │   └── post.endpoint.ts
│   │
│   ├── media/
│   │   ├── media.service.ts
│   │   └── media.endpoint.ts
│   │
│   ├── product/
│   │   ├── product.service.ts
│   │   └── product.endpoint.ts
│   │
│   ├── taxonomy/
│   │   ├── taxonomy.service.ts
│   │   └── taxonomy.endpoint.ts
│   │
│   └── resource/
│       ├── resource.service.ts
│       └── resource.endpoint.ts
├── tools/                          # MCP 工具定义
│   ├── post/
│   │   ├── list.ts
│   │   ├── get.ts
│   │   ├── create.ts
│   │   ├── update.ts
│   │   └── delete.ts
│   │
│   ├── media/
│   ├── product/
│   ├── taxonomy/
│   └── resource/
│
├── schemas/                        # MCP 参数 Schema
│   ├── common.schema.ts
│   ├── post.schema.ts
│   ├── media.schema.ts
│   └── resource.schema.ts