import path from "node:path";
/** 持久化管理 WordPress 站点连接与加密凭据。 */
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

/** 凭据库当前使用的磁盘格式版本。 */
const VAULT_VERSION = 1;
/** AES-GCM 加解密时绑定的固定附加认证数据。 */
const VAULT_AAD = Buffer.from("wp-api-vault-v1", "utf8");
/** 等待另一个进程释放凭据库写锁的最长时间。 */
const LOCK_TIMEOUT_MS = 5_000;
/** 超过该时间的锁文件视为异常退出遗留锁。 */
const STALE_LOCK_MS = 30_000;
/**
 * 返回项目根目录中的默认 MySQL 配置文件路径。
 * 源码运行时模块位于 shared，编译后模块位于 build/shared，需要分别回退一层或两层。
 */
function resolveDefaultDatabaseConfigPath(): string {
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const parentDirectory = path.dirname(moduleDirectory);
  const projectDirectory = path.basename(parentDirectory) === "build"
    ? path.dirname(parentDirectory)
    : parentDirectory;
  return path.join(projectDirectory, "db.json");
}

/** 项目根目录中默认的 MySQL 配置文件路径。 */
const DEFAULT_DATABASE_CONFIG_PATH = resolveDefaultDatabaseConfigPath();

/** 保存到加密凭据库中的完整 WordPress client。 */
export interface StoredClient {
  /** client 名称。 */
  name: string;
  /** WordPress 站点地址。 */
  siteUrl: string;
  /** WordPress 用户名。 */
  username: string;
  /** WordPress 应用密码。 */
  appPassword: string;
  /** Chufan 请求签名使用的共享密码。 */
  chufanPassword: string;
}

/** 对 Agent 展示时不包含用户名和密码的连接摘要。 */
export interface PublicClient {
  /** client 名称。 */
  name: string;
  /** WordPress 站点地址。 */
  siteUrl: string;
}

/** 解密后的本地 wp-api 配置结构。 */
export interface ConfigData {
  /** 已保存的 client 列表。 */
  clients: StoredClient[];
}

/** ConfigStore 构造参数。 */
export interface ConfigStoreOptions {
  /** 覆盖默认配置目录。 */
  configDir?: string;
  /** 覆盖 MySQL 配置文件路径，主要用于受控部署和测试。 */
  databaseConfigPath?: string;
}

/** db.json 中允许配置的 MySQL 连接参数。 */
interface DatabaseConfig {
  /** MySQL 服务地址。 */
  host: string;
  /** MySQL 服务端口。 */
  port: number;
  /** 保存 WordPress 连接的数据库名称。 */
  database: string;
  /** MySQL 登录用户。 */
  user: string;
  /** MySQL 登录密码。 */
  password: string;
}

/** MySQL users 表返回的单行数据。 */
interface DatabaseClientRow extends RowDataPacket {
  /** 连接名称。 */
  name: string;
  /** WordPress 站点地址。 */
  domain: string;
  /** WordPress 用户名。 */
  wp_user: string;
  /** WordPress 应用密码。 */
  app_password: string;
  /** Chufan 共享密码。 */
  chufan_password: string;
}

/** AES-GCM 加密凭据库的 JSON 外层结构。 */
interface VaultEnvelope {
  /** 磁盘格式版本。 */
  version: number;
  /** 加密算法标识。 */
  algorithm: "aes-256-gcm";
  /** Base64 编码的随机初始化向量。 */
  iv: string;
  /** Base64 编码的 GCM 认证标签。 */
  authTag: string;
  /** Base64 编码的密文。 */
  ciphertext: string;
}

/** 返回默认用户级配置目录，允许通过环境变量隔离不同实例。 */
function defaultConfigDir(): string {
  const configuredDirectory = process.env.WP_API_CONFIG_DIR?.trim();
  return configuredDirectory ? path.resolve(configuredDirectory) : path.join(os.homedir(), ".wp-api");
}

/** 判断任意值是否是非数组对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 读取非空数据库配置字符串，并在字段无效时提供明确错误。 */
function requireDatabaseString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Database configuration field "${fieldName}" must be a non-empty string.`);
  }
  return value.trim();
}

/** 校验并归一化 Chufan 共享密码，不接受空值或旧密码回退。 */
function normalizeChufanPassword(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("Chufan Password must be a non-empty string.");
  }
  return value.trim();
}

/** 校验 db.json 内容并返回可传给 mysql2 的连接配置。 */
function parseDatabaseConfig(value: unknown): DatabaseConfig {
  if (!isRecord(value)) throw new Error("Database configuration must be a JSON object.");
  const port = value.port;
  if (!Number.isSafeInteger(port) || Number(port) < 1 || Number(port) > 65_535) {
    throw new Error("Database configuration field \"port\" must be a valid TCP port.");
  }
  if (typeof value.password !== "string") {
    throw new Error("Database configuration field \"password\" must be a string.");
  }
  return {
    host: requireDatabaseString(value.host, "host"),
    port: Number(port),
    database: requireDatabaseString(value.database, "database"),
    user: requireDatabaseString(value.user, "user"),
    password: value.password
  };
}

/** 从指定文件读取并严格校验 MySQL 配置，避免把密码写入日志。 */
async function readDatabaseConfig(configPath: string): Promise<DatabaseConfig> {
  try {
    return parseDatabaseConfig(JSON.parse(await readFile(configPath, "utf8")));
  } catch (error) {
    throw new Error(`MySQL configuration could not be loaded from ${configPath}.`, { cause: error });
  }
}

/** 把 MySQL users 表记录转换为内部连接结构。 */
function databaseRowToStoredClient(row: DatabaseClientRow): StoredClient {
  return {
    name: row.name,
    siteUrl: row.domain,
    username: row.wp_user,
    appPassword: row.app_password,
    chufanPassword: normalizeChufanPassword(row.chufan_password)
  };
}

/** 判断任意值是否是具有全部必填字符串字段的 client。 */
function isStoredClient(value: unknown): value is StoredClient {
  return isRecord(value)
    && typeof value.name === "string"
    && typeof value.siteUrl === "string"
    && typeof value.username === "string"
    && typeof value.appPassword === "string"
    && typeof value.chufanPassword === "string"
    && value.chufanPassword.trim().length > 0;
}

/** 把解密后的未知 JSON 校验并归一化为当前配置结构。 */
function parseConfigData(value: unknown): ConfigData {
  if (!isRecord(value) || !Array.isArray(value.clients)) {
    throw new Error("Credential vault payload is invalid.");
  }
  const clients = value.clients.filter(isStoredClient).map((client) => ({
    ...client,
    chufanPassword: normalizeChufanPassword(client.chufanPassword)
  }));
  if (clients.length !== value.clients.length) {
    throw new Error("Credential vault contains an invalid client.");
  }
  return {
    clients
  };
}

/** 把未知 JSON 校验为当前 AES-GCM 外层结构。 */
function parseVaultEnvelope(value: unknown): VaultEnvelope {
  if (!isRecord(value)
    || value.version !== VAULT_VERSION
    || value.algorithm !== "aes-256-gcm"
    || typeof value.iv !== "string"
    || typeof value.authTag !== "string"
    || typeof value.ciphertext !== "string") {
    throw new Error("Credential vault envelope is invalid.");
  }
  return value as unknown as VaultEnvelope;
}

/** 隐藏 client 中的用户名和应用密码，生成可安全展示的对象。 */
function sanitizeClient(client: StoredClient): PublicClient {
  return { name: client.name, siteUrl: client.siteUrl };
}

/** 把未知错误缩窄为带 code 字段的 Node 文件系统错误。 */
function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error;
}

/** 暂停指定毫秒数，用于等待跨进程锁释放。 */
function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** 尽可能把目录或文件权限收紧到指定模式。 */
async function tightenPermissions(targetPath: string, mode: number): Promise<void> {
  try {
    await chmod(targetPath, mode);
  } catch (error) {
    const unsupportedOnWindows = process.platform === "win32"
      && isNodeError(error)
      && ["EINVAL", "ENOSYS", "ENOTSUP", "EPERM"].includes(error.code ?? "");
    if (!unsupportedOnWindows) throw error;
  }
}

/** 以原子替换方式写入仅限当前用户访问的 UTF-8 文件。 */
async function writeFileAtomic(directory: string, targetPath: string, content: string): Promise<void> {
  const temporaryPath = path.join(directory, `.${path.basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
  let temporaryCreated = false;
  try {
    const temporaryFile = await open(temporaryPath, "wx", 0o600);
    temporaryCreated = true;
    try {
      await temporaryFile.writeFile(content, "utf8");
      await temporaryFile.sync();
    } finally {
      await temporaryFile.close();
    }
    await rename(temporaryPath, targetPath);
    temporaryCreated = false;
    await tightenPermissions(targetPath, 0o600);
  } finally {
    if (temporaryCreated) await rm(temporaryPath, { force: true });
  }
}

/** 管理 MySQL WordPress 凭据，并兼容旧版加密文件存储和自动迁移。 */
export class ConfigStore {
  /** 按凭据库路径共享的进程内写入队列。 */
  private static readonly writeQueues = new Map<string, Promise<void>>();
  /** 凭据库目录路径。 */
  readonly configDir: string;
  /** 加密凭据文件完整路径。 */
  readonly vaultPath: string;
  /** 主机随机密钥文件完整路径。 */
  readonly keyPath: string;
  /** 跨进程锁文件完整路径。 */
  readonly lockPath: string;
  /** 是否使用 MySQL 作为当前实例的主存储。 */
  readonly usesDatabase: boolean;
  /** 当前实例读取的 MySQL 配置文件路径。 */
  readonly databaseConfigPath: string;
  /** 延迟创建的 MySQL 连接池。 */
  private databasePool?: Pool;
  /** 建表和旧凭据迁移共用的单次初始化任务。 */
  private databaseReady?: Promise<void>;

  /** 创建一个绑定到指定用户配置目录的凭据存储器。 */
  constructor({ configDir, databaseConfigPath }: ConfigStoreOptions = {}) {
    const configuredDirectory = process.env.WP_API_CONFIG_DIR?.trim();
    this.configDir = configDir ? path.resolve(configDir) : defaultConfigDir();
    this.vaultPath = path.join(this.configDir, "vault.json");
    this.keyPath = path.join(this.configDir, "vault.key");
    this.lockPath = path.join(this.configDir, ".vault.lock");
    this.usesDatabase = configDir === undefined && !configuredDirectory;
    this.databaseConfigPath = path.resolve(
      databaseConfigPath
        ?? process.env.WP_API_DB_CONFIG?.trim()
        ?? DEFAULT_DATABASE_CONFIG_PATH
    );
  }

  /** 创建 MySQL 连接池、确保 users 表存在并迁移旧加密凭据。 */
  private async initializeDatabase(): Promise<void> {
    const config = await readDatabaseConfig(this.databaseConfigPath);
    const pool = mysql.createPool({
      ...config,
      waitForConnections: true,
      connectionLimit: 5,
      maxIdle: 5,
      idleTimeout: 60_000,
      enableKeepAlive: true,
      charset: "utf8mb4"
    });
    this.databasePool = pool;
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS users (
        name VARCHAR(100) NOT NULL PRIMARY KEY,
        domain VARCHAR(2048) NOT NULL,
        wp_user VARCHAR(191) NOT NULL,
        app_password TEXT NOT NULL,
        chufan_password TEXT NOT NULL
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await this.migrateLegacyVault(pool);
    } catch (error) {
      this.databasePool = undefined;
      await pool.end().catch(() => undefined);
      throw new Error("MySQL credential storage could not be initialized.", { cause: error });
    }
  }

  /** 返回完成初始化的 MySQL 连接池，并让并发首请求共享同一初始化过程。 */
  private async getDatabasePool(): Promise<Pool> {
    if (!this.databaseReady) this.databaseReady = this.initializeDatabase();
    await this.databaseReady;
    if (!this.databasePool) throw new Error("MySQL credential storage is unavailable.");
    return this.databasePool;
  }

  /** 将旧加密凭据导入 users 表，并把原凭据文件改名保留为迁移备份。 */
  private async migrateLegacyVault(pool: Pool): Promise<void> {
    const vaultExists = await stat(this.vaultPath).then((entry) => entry.isFile()).catch((error: unknown) => {
      if (isNodeError(error) && error.code === "ENOENT") return false;
      throw error;
    });
    if (!vaultExists) return;

    const legacyConfig = await this.readConfig();
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const client of legacyConfig.clients) {
        await connection.execute(
          "INSERT IGNORE INTO users (name, domain, wp_user, app_password, chufan_password) VALUES (?, ?, ?, ?, ?)",
          [client.name, client.siteUrl, client.username, client.appPassword, client.chufanPassword]
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }

    const preferredBackupPath = path.join(this.configDir, "vault.mysql-backup.json");
    const preferredBackupExists = await stat(preferredBackupPath).then(() => true).catch((error: unknown) => {
      if (isNodeError(error) && error.code === "ENOENT") return false;
      throw error;
    });
    const backupPath = preferredBackupExists
      ? path.join(this.configDir, `vault.mysql-backup.${randomUUID()}.json`)
      : preferredBackupPath;
    await rename(this.vaultPath, backupPath);
  }

  /** 创建并收紧凭据库目录权限。 */
  private async ensureDirectory(): Promise<void> {
    await mkdir(this.configDir, { recursive: true, mode: 0o700 });
    await tightenPermissions(this.configDir, 0o700);
  }

  /** 读取并校验现有主机密钥；仅在写入时允许创建新密钥。 */
  private async readKey(createIfMissing: boolean): Promise<Buffer> {
    try {
      const encodedKey = (await readFile(this.keyPath, "utf8")).trim();
      const key = Buffer.from(encodedKey, "base64");
      if (key.length !== 32 || key.toString("base64") !== encodedKey) {
        throw new Error("Credential vault key is invalid.");
      }
      return key;
    } catch (error) {
      if (!createIfMissing || !isNodeError(error) || error.code !== "ENOENT") throw error;
      const key = randomBytes(32);
      await writeFileAtomic(this.configDir, this.keyPath, `${key.toString("base64")}\n`);
      return key;
    }
  }

  /** 解密并严格校验磁盘中的凭据库内容。 */
  private async readConfig(): Promise<ConfigData> {
    try {
      const envelope = parseVaultEnvelope(JSON.parse(await readFile(this.vaultPath, "utf8")));
      const key = await this.readKey(false);
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
      decipher.setAAD(VAULT_AAD);
      decipher.setAuthTag(Buffer.from(envelope.authTag, "base64"));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, "base64")),
        decipher.final()
      ]);
      try {
        return parseConfigData(JSON.parse(plaintext.toString("utf8")));
      } finally {
        plaintext.fill(0);
        key.fill(0);
      }
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") return { clients: [] };
      throw new Error("Credential vault could not be decrypted or is invalid.", { cause: error });
    }
  }

  /** 加密并原子替换完整凭据库。 */
  private async writeConfig(data: ConfigData): Promise<void> {
    await this.ensureDirectory();
    const key = await this.readKey(true);
    const iv = randomBytes(12);
    const plaintext = Buffer.from(`${JSON.stringify(data)}\n`, "utf8");
    try {
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(VAULT_AAD);
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      const envelope: VaultEnvelope = {
        version: VAULT_VERSION,
        algorithm: "aes-256-gcm",
        iv: iv.toString("base64"),
        authTag: cipher.getAuthTag().toString("base64"),
        ciphertext: ciphertext.toString("base64")
      };
      await writeFileAtomic(this.configDir, this.vaultPath, `${JSON.stringify(envelope, null, 2)}\n`);
    } finally {
      plaintext.fill(0);
      key.fill(0);
    }
  }

  /** 获取跨进程独占锁，并返回负责释放锁的函数。 */
  private async acquireFileLock(): Promise<() => Promise<void>> {
    await this.ensureDirectory();
    const startedAt = Date.now();
    while (Date.now() - startedAt < LOCK_TIMEOUT_MS) {
      try {
        const lockFile = await open(this.lockPath, "wx", 0o600);
        await lockFile.writeFile(`${process.pid}\n${Date.now()}\n`, "utf8");
        return async () => {
          await lockFile.close();
          await rm(this.lockPath, { force: true });
        };
      } catch (error) {
        if (!isNodeError(error) || error.code !== "EEXIST") throw error;
        const lockStats = await stat(this.lockPath).catch(() => null);
        if (lockStats && Date.now() - lockStats.mtimeMs > STALE_LOCK_MS) {
          await rm(this.lockPath, { force: true });
          continue;
        }
        await delay(50);
      }
    }
    throw new Error("Credential vault is busy. Try again shortly.");
  }

  /** 将读改写操作依次加入进程内队列，并在执行时持有跨进程文件锁。 */
  private async withWriteLock<T>(operation: () => Promise<T>): Promise<T> {
    const lockKey = process.platform === "win32" ? this.vaultPath.toLowerCase() : this.vaultPath;
    const previous = ConfigStore.writeQueues.get(lockKey) ?? Promise.resolve();
    let releaseQueue: () => void = () => undefined;
    const current = new Promise<void>((resolve) => { releaseQueue = resolve; });
    const queueTail = previous.then(() => current, () => current);
    ConfigStore.writeQueues.set(lockKey, queueTail);
    await previous.catch(() => undefined);
    let releaseFileLock: (() => Promise<void>) | undefined;
    try {
      releaseFileLock = await this.acquireFileLock();
      return await operation();
    } finally {
      await releaseFileLock?.();
      releaseQueue();
      if (ConfigStore.writeQueues.get(lockKey) === queueTail) ConfigStore.writeQueues.delete(lockKey);
    }
  }

  /** 从 MySQL 读取全部连接，并按名称稳定排序。 */
  private async listDatabaseClients(): Promise<StoredClient[]> {
    const pool = await this.getDatabasePool();
    const [rows] = await pool.query<DatabaseClientRow[]>(
      "SELECT name, domain, wp_user, app_password, chufan_password FROM users ORDER BY name ASC"
    );
    return rows.map(databaseRowToStoredClient);
  }

  /** 在 MySQL 中新增、更新或重命名连接，并保证重命名过程位于同一事务。 */
  private async saveDatabaseClient(client: StoredClient, originalName: string): Promise<PublicClient> {
    const pool = await this.getDatabasePool();
    const normalizedClient = {
      ...client,
      chufanPassword: normalizeChufanPassword(client.chufanPassword)
    };
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      if (originalName !== normalizedClient.name) {
        const [conflicts] = await connection.query<DatabaseClientRow[]>(
          "SELECT name FROM users WHERE name = ? LIMIT 1 FOR UPDATE",
          [normalizedClient.name]
        );
        if (conflicts.length > 0) throw new Error(`Client "${normalizedClient.name}" already exists.`);
        await connection.execute("DELETE FROM users WHERE name = ?", [originalName]);
      }
      await connection.execute(
        `INSERT INTO users (name, domain, wp_user, app_password, chufan_password)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE domain = VALUES(domain), wp_user = VALUES(wp_user),
         app_password = VALUES(app_password), chufan_password = VALUES(chufan_password)`,
        [normalizedClient.name, normalizedClient.siteUrl, normalizedClient.username, normalizedClient.appPassword, normalizedClient.chufanPassword]
      );
      await connection.commit();
      return sanitizeClient(normalizedClient);
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }
  }

  /** 关闭当前实例创建的 MySQL 连接池。 */
  async close(): Promise<void> {
    const pool = this.databasePool;
    this.databasePool = undefined;
    this.databaseReady = undefined;
    if (pool) await pool.end();
  }

  /** 返回全部已保存连接的安全摘要，并按名称稳定排序。 */
  async listClients(): Promise<PublicClient[]> {
    if (this.usesDatabase) return (await this.listDatabaseClients()).map(sanitizeClient);
    const config = await this.readConfig();
    return config.clients.slice().sort((left, right) => left.name.localeCompare(right.name)).map(sanitizeClient);
  }

  /** 返回仅供受令牌保护的本地配置 UI 使用的连接资料，密码始终省略。 */
  async listClientsForConfiguration(): Promise<Array<PublicClient & { username: string; passwordSet: boolean; chufanPasswordSet: boolean }>> {
    const clients = this.usesDatabase
      ? await this.listDatabaseClients()
      : (await this.readConfig()).clients.slice().sort((left, right) => left.name.localeCompare(right.name));
    return clients.map((client) => ({
      name: client.name,
      siteUrl: client.siteUrl,
      username: client.username,
      passwordSet: client.appPassword.length > 0,
      chufanPasswordSet: client.chufanPassword.length > 0
    }));
  }

  /** 新增或更新连接；originalName 不同时执行重命名。 */
  async saveClient(client: StoredClient, originalName: string = client.name): Promise<PublicClient> {
    if (this.usesDatabase) return this.saveDatabaseClient(client, originalName);
    return this.withWriteLock(async () => {
      const config = await this.readConfig();
      const normalizedClient = {
        ...client,
        chufanPassword: normalizeChufanPassword(client.chufanPassword)
      };
      if (originalName !== client.name && config.clients.some((entry) => entry.name === client.name)) {
        throw new Error(`Client "${client.name}" already exists.`);
      }
      const existingIndex = config.clients.findIndex((entry) => entry.name === originalName);
      if (existingIndex >= 0) config.clients[existingIndex] = normalizedClient;
      else config.clients.push(normalizedClient);
      await this.writeConfig(config);
      return sanitizeClient(normalizedClient);
    });
  }

  /** 读取指定连接的完整凭据，仅供内部创建已认证 WordPressClient。 */
  async getClient(name: string): Promise<StoredClient | null> {
    if (this.usesDatabase) {
      const pool = await this.getDatabasePool();
      const [rows] = await pool.query<DatabaseClientRow[]>(
        "SELECT name, domain, wp_user, app_password, chufan_password FROM users WHERE name = ? LIMIT 1",
        [name]
      );
      return rows[0] ? databaseRowToStoredClient(rows[0]) : null;
    }
    const config = await this.readConfig();
    return config.clients.find((entry) => entry.name === name) ?? null;
  }

  /** 删除指定连接。 */
  async removeClient(name: string): Promise<void> {
    if (this.usesDatabase) {
      const pool = await this.getDatabasePool();
      const [result] = await pool.execute<ResultSetHeader>("DELETE FROM users WHERE name = ?", [name]);
      if (result.affectedRows === 0) throw new Error(`Client "${name}" not found.`);
      return;
    }
    await this.withWriteLock(async () => {
      const config = await this.readConfig();
      if (!config.clients.some((entry) => entry.name === name)) throw new Error(`Client "${name}" not found.`);
      config.clients = config.clients.filter((entry) => entry.name !== name);
      await this.writeConfig(config);
    });
  }

}
