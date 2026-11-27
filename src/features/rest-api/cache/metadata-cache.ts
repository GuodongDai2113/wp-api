/** 有界公共元数据缓存的条目，成功值与同请求合并中的 Promise 共用生命周期。 */
interface CacheEntry {
  /** 当前查询或已完成查询。 */
  promise: Promise<unknown>;
  /** 成功加载后的有效期；加载期间为无限大。 */
  expiresAt: number;
  /** 缓存值紧凑 JSON 字节数，加载期间为零。 */
  bytes: number;
}

/** 每个服务上下文独立持有公共缓存，不跨服务或 fetch 实现共享。 */
const caches = new WeakMap<object, MetadataCache>();

/** 获取服务实例缓存；认证元数据未进入此缓存，无需在键中保存用户或密码。 */
export function getMetadataCache(context: { metadataTtlMs?: number }): MetadataCache {
  let cache = caches.get(context);
  if (!cache) { cache = new MetadataCache(context.metadataTtlMs); caches.set(context, cache); }
  return cache;
}

/** 仅缓存公共 REST 元数据，不接收认证凭据、正文、写入结果或 Elementor 基线。 */
export class MetadataCache {
  /** 固定数量和总字节上限内的 LRU 条目。 */
  private readonly entries = new Map<string, CacheEntry>();
  /** 初始化 TTL 与预算，零 TTL 显式关闭缓存。 */
  constructor(
    /** 成功值的有效期，单位毫秒。 */
    private readonly ttlMs = 30000,
    /** 缓存中所有成功值的紧凑 JSON 总字节上限。 */
    private readonly maxBytes = 8 * 1024 * 1024
  ) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 0 || !Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError("Invalid metadata cache limits.");
  }
  /** 按规范站点和请求路径共享查询；刷新隔离旧请求，失败不缓存，超预算值直接返回。 */
  async get<T>(key: string, load: () => Promise<T>, refresh = false): Promise<T> {
    if (!this.ttlMs) return load();
    const existing = this.entries.get(key);
    if (!refresh && existing && existing.expiresAt > Date.now()) {
      this.entries.delete(key); this.entries.set(key, existing);
      return structuredClone(await existing.promise) as T;
    }
    this.entries.delete(key);
    const entry: CacheEntry = { promise: Promise.resolve(undefined), expiresAt: Infinity, bytes: 0 };
    entry.promise = Promise.resolve().then(load).then((value) => {
      if (this.entries.get(key) === entry) {
        entry.bytes = Buffer.byteLength(JSON.stringify(value));
        entry.expiresAt = Date.now() + this.ttlMs;
        this.trim();
      }
      return value;
    }).catch((error) => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw error;
    });
    this.entries.set(key, entry);
    this.trim();
    return structuredClone(await entry.promise) as T;
  }
  /** 淘汰过期、最旧或过大的条目，未完成请求仍可完成但不再占用缓存槽位。 */
  private trim(): void {
    let bytes = 0;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= Date.now()) this.entries.delete(key);
      else bytes += entry.bytes;
    }
    for (const [key, entry] of this.entries) {
      if (bytes <= this.maxBytes && this.entries.size <= 64) break;
      this.entries.delete(key); bytes -= entry.bytes;
    }
  }
}
/** 缓存公开的 WordPress REST 元数据。 */
