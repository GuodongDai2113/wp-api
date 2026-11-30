import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { loadProjectEnvironment } from "../config/project.js";
import type { EnvironmentSource } from "../config/environment.js";


/** 保存在数据库中的完整 WordPress 连接凭据。 */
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

/** ConfigStore 构造参数。 */
export interface ConfigStoreOptions {
  /** 覆盖统一项目环境快照，主要用于受控部署和测试。 */
  environment?: EnvironmentSource;
}

/** .env 中的 MySQL 参数校验后的连接配置。 */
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

/** 校验项目环境变量并返回可传给 mysql2 的连接配置。 */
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

/** 隐藏 client 中的用户名和应用密码，生成可安全展示的对象。 */
function sanitizeClient(client: StoredClient): PublicClient {
  return { name: client.name, siteUrl: client.siteUrl };
}

/** 仅通过 MySQL 保存 WordPress 站点连接；数据库不可用时直接报错。 */
export class ConfigStore {
  /** 当前实例使用的项目环境配置快照。 */
  private readonly environment: EnvironmentSource;
  /** 首次访问时创建、由本实例负责关闭的连接池。 */
  private databasePool?: Pool;
  /** 并发首请求共用的数据库初始化任务。 */
  private databaseReady?: Promise<void>;

  /** 使用显式环境快照或统一项目 .env 配置创建数据库存储器。 */
  constructor({ environment }: ConfigStoreOptions = {}) {
    this.environment = Object.freeze({ ...(environment ?? loadProjectEnvironment()) });
  }

  /** 创建 MySQL 连接池并确保 users 表存在。 */
  private async initializeDatabase(): Promise<void> {
    const config = parseDatabaseConfig({
      host: this.environment.WP_API_DB_HOST,
      port: Number(this.environment.WP_API_DB_PORT ?? "3306"),
      database: this.environment.WP_API_DB_NAME,
      user: this.environment.WP_API_DB_USER,
      password: this.environment.WP_API_DB_PASSWORD
    });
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
        const [deleteResult] = await connection.execute<ResultSetHeader>(
          "DELETE FROM users WHERE name = ?",
          [originalName]
        );
        if (deleteResult.affectedRows !== 1) {
          throw new Error(`Client "${originalName}" not found.`);
        }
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

  /** 返回按名称排序的安全摘要，不公开任何认证信息。 */
  async listClients(): Promise<PublicClient[]> {
    return (await this.listDatabaseClients()).map(sanitizeClient);
  }

  /** 为本地配置页面返回用户名和密码设置状态，不返回密码本身。 */
  async listClientsForConfiguration(): Promise<ConfigurationClient[]> {
    return (await this.listDatabaseClients()).map((client) => ({
      ...sanitizeClient(client), username: client.username,
      passwordSet: client.appPassword.length > 0, chufanPasswordSet: client.chufanPassword.length > 0
    }));
  }

  /** 在数据库中新增、更新或以事务重命名连接。 */
  async saveClient(client: StoredClient, originalName: string = client.name): Promise<PublicClient> {
    return this.saveDatabaseClient(client, originalName);
  }

  /** 按连接名称读取完整凭据，仅用于内部创建 core 客户端。 */
  async getClient(name: string): Promise<StoredClient | null> {
    const pool = await this.getDatabasePool();
    const [rows] = await pool.query<DatabaseClientRow[]>(
      "SELECT name, domain, wp_user, app_password, chufan_password FROM users WHERE name = ? LIMIT 1", [name]
    );
    return rows[0] ? databaseRowToStoredClient(rows[0]) : null;
  }

  /** 删除数据库中的指定连接，名称不存在时返回明确错误。 */
  async removeClient(name: string): Promise<void> {
    const pool = await this.getDatabasePool();
    const [result] = await pool.execute<ResultSetHeader>("DELETE FROM users WHERE name = ?", [name]);
    if (result.affectedRows === 0) throw new Error('Client "' + name + '" not found.');
  }
}

/** 受令牌保护的本地配置界面可以读取的连接资料。 */
export interface ConfigurationClient extends PublicClient {
  /** WordPress 登录用户名。 */
  username: string;
  /** 是否已设置 WordPress 应用密码。 */
  passwordSet: boolean;
  /** 是否已设置 Chufan 签名密码。 */
  chufanPasswordSet: boolean;
}
