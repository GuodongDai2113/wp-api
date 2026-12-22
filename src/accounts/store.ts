import { normalizeClientSiteUrl as normalizeBaseUrl } from "./url.js";
import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { encrypt, decrypt, readKey, type EncryptedPassword } from "./crypto.js";
import type { Account, CreateAccountInput, UpdateAccountInput } from "./types.js";

/** 仅选取可公开的账号字段，避免返回存储记录中的凭据。 */
function summarize({ name, siteUrl, username }: Account): Account {
  return { name, siteUrl, username };
}

/** 本地账号文件只接受第一版加密格式。 */
interface AccountDocument {
  /** 账号格式版本。 */
  version: 1;
  /** 保留连接信息和密文，禁止存储明文密码。 */
  accounts: Array<
    Account & {
      /** 已绑定账号名称的密码密文。 */
      app_password: EncryptedPassword;
    }
  >;
}

/** 严格比较 JSON 对象的自有字段，拒绝缺失字段、额外字段和数组。 */
function hasFields(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

/** 账号名称和登录名必须非空且不含首尾空白。 */
function validName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

/** 读写共用同一套结构校验，站点地址还须通过客户端的地址规范化检查。 */
function isAccountDocument(value: unknown): value is AccountDocument {
  if (!hasFields(value, ["version", "accounts"]) || value.version !== 1 || !Array.isArray(value.accounts)) return false;
  return value.accounts.every((entry: unknown) => {
    if (!hasFields(entry, ["name", "username", "siteUrl", "app_password"])) return false;
    const password = entry.app_password;
    return (
      validName(entry.name) &&
      entry.name.length <= 100 &&
      validName(entry.username) &&
      typeof entry.siteUrl === "string" &&
      URL.canParse(entry.siteUrl) &&
      hasFields(password, ["nonce", "tag", "ciphertext"]) &&
      typeof password.nonce === "string" &&
      /^[0-9a-f]{24}$/.test(password.nonce) &&
      typeof password.tag === "string" &&
      /^[0-9a-f]{32}$/.test(password.tag) &&
      typeof password.ciphertext === "string" &&
      /^(?:[0-9a-f]{2})+$/.test(password.ciphertext)
    );
  });
}

/** 校验并规范化输入快照，在加密前确定名称，确保认证数据和保存名称一致。 */
function normalizeAccount(client: CreateAccountInput): CreateAccountInput {
  if (
    !client ||
    typeof client.name !== "string" ||
    !client.name.trim() ||
    client.name.trim().length > 100 ||
    typeof client.username !== "string" ||
    !client.username.trim() ||
    typeof client.appPassword !== "string" ||
    !client.appPassword.trim()
  ) {
    throw new TypeError("Invalid account details.");
  }
  return {
    name: client.name.trim(),
    username: client.username.trim(),
    siteUrl: normalizeBaseUrl(client.siteUrl),
    appPassword: client.appPassword,
  };
}

/** 规范化账号查找名称，拒绝空名称而不创建账号目录。 */
function normalizeAccountName(name: string): string {
  if (typeof name !== "string" || !name.trim()) throw new TypeError("Enter an account name.");
  return name.trim();
}

/** 判断文件系统错误码，避免把其他失败当作文件缺失。 */
function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** 以独立 JSON 文件存储账号；仅在内部取用账号时解密密码。 */
export class AccountStore {
  /** 账号与密钥文件所在目录。 */
  private readonly directory: string;

  /** 创建文件存储器，不读取或迁移任何旧配置。 */
  constructor(directory: string) {
    this.directory = directory;
  }

  /** 锁定账号目录后读取最新文档，串行执行校验、密钥初始化、变更和原子提交。 */
  private async mutate<T>(change: (document: AccountDocument, key: Buffer | null) => T | Promise<T>): Promise<T> {
    // 只有写入操作需要跨进程文件锁。
    const { default: lockfile } = await import("proper-lockfile");
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const lease = new AbortController();
    const release = await lockfile.lock(this.directory, {
      /** 首次保存时账号文件尚不存在，使用目录内固定的锁路径协调所有进程。 */
      lockfilePath: join(this.directory, "accounts.json.lock"),
      /** 持锁期间定时续期，异常退出后允许其他进程回收失效锁。 */
      stale: 10_000,
      /** 退避等待的总时长覆盖失效锁的回收周期。 */
      retries: { retries: 65, minTimeout: 10, maxTimeout: 200, factor: 1.5, randomize: true },
      /** 检测到失锁时取消本次提交，避免异步抛错导致宿主进程退出。 */
      onCompromised: (error) => lease.abort(error),
    });
    try {
      const document = await this.readDocument();
      const key = document.accounts.length ? await readKey(this.directory, false) : null;
      const result = await change(document, key);
      if (!isAccountDocument(document)) throw new Error("Invalid account details.");
      await this.write(document, lease.signal);
      return result;
    } finally {
      if (!lease.signal.aborted) await release();
    }
  }

  /** 通过同目录临时文件原子替换，提交前检查是否已经失锁。 */
  private async write(document: AccountDocument, signal: AbortSignal): Promise<void> {
    const temporary = join(this.directory, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(document, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      signal.throwIfAborted();
      await rename(temporary, join(this.directory, "accounts.json"));
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }

  /** 只读加载账号，避免首次列表请求创建密钥或用空文档覆盖并发保存的账号。 */
  private async readDocument(): Promise<AccountDocument> {
    let document: AccountDocument;
    try {
      const parsed: unknown = JSON.parse(await readFile(join(this.directory, "accounts.json"), "utf8"));
      if (!isAccountDocument(parsed)) throw new Error();
      document = parsed;
      if (new Set(document.accounts.map((entry) => entry.name)).size !== document.accounts.length) throw new Error();
      for (const entry of document.accounts) normalizeBaseUrl(entry.siteUrl);
    } catch (error) {
      if (!hasCode(error, "ENOENT"))
        throw new Error("Invalid account file format. The existing file was left unchanged.");
      document = { version: 1, accounts: [] };
    }
    return document;
  }

  /** 直接按名称查找账号摘要，不加载密钥或排序其他记录。 */
  async get(name: string): Promise<Account | null> {
    name = normalizeAccountName(name);
    const entry = (await this.readDocument()).accounts.find((row) => row.name === name);
    return entry ? summarize(entry) : null;
  }

  /** 按名称返回全部账号摘要，不加载密钥。 */
  async list(): Promise<Account[]> {
    return (await this.readDocument()).accounts.map(summarize).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 在写锁内检查名称唯一性，并在首次创建时初始化密钥。 */
  async create(input: CreateAccountInput): Promise<Account> {
    const account = normalizeAccount(input);
    return this.mutate(async (document, key) => {
      if (document.accounts.some((entry) => entry.name === account.name)) throw new Error("Account already exists.");
      const summary = summarize(account);
      document.accounts.push({
        ...summary,
        /** 使用账号名称绑定密码密文，兼容第一版文件。 */
        app_password: encrypt(
          account.appPassword,
          key ?? (await readKey(this.directory, true)),
          account.name + ":app_password",
        ),
      });
      return summary;
    });
  }

  /** 在写锁内合并局部修改，改名时重新绑定密文，跨站点或登录名变更必须重新提供密码。 */
  async update(name: string, patch: UpdateAccountInput): Promise<Account> {
    name = normalizeAccountName(name);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new TypeError("Invalid account patch.");
    const changes = { ...patch };
    if (
      !Object.keys(changes).length ||
      Object.keys(changes).some((key) => !["name", "siteUrl", "username", "appPassword"].includes(key))
    )
      throw new TypeError("Invalid account patch.");
    return this.mutate((document, key) => {
      const entry = document.accounts.find((account) => account.name === name);
      if (!entry || !key) throw new Error("Account not found.");
      const next = normalizeAccount({
        /** 保留未修改的连接属性。 */
        name: entry.name,
        /** 原始站点地址。 */
        siteUrl: entry.siteUrl,
        /** 原始登录名。 */
        username: entry.username,
        /** 只有未设置新密码时才取出旧密码。 */
        appPassword: changes.appPassword ?? decrypt(entry.app_password, key, name + ":app_password"),
        ...changes,
      });
      if (changes.appPassword === undefined && (entry.siteUrl !== next.siteUrl || entry.username !== next.username))
        throw new Error("Changing site or username requires a new application password.");
      if (document.accounts.some((other) => other !== entry && other.name === next.name))
        throw new Error("Account already exists.");
      const { name: nextName, username, siteUrl, appPassword } = next;
      entry.name = nextName;
      entry.username = username;
      entry.siteUrl = siteUrl;
      entry.app_password = encrypt(appPassword, key, nextName + ":app_password");
      return summarize(entry);
    });
  }

  /** 内部取用账号时解密，不缓存明文密码。 */
  async getCredentials(name: string): Promise<CreateAccountInput | null> {
    name = normalizeAccountName(name);
    const document = await this.readDocument();
    const entry = document.accounts.find((entry) => entry.name === name);
    if (!entry) return null;
    const key = await readKey(this.directory, false);
    return {
      name: entry.name,
      siteUrl: entry.siteUrl,
      username: entry.username,
      appPassword: decrypt(entry.app_password, key, `${name}:app_password`),
    };
  }

  /** 删除指定账号，保留其他记录的密文。 */
  async remove(name: string): Promise<void> {
    name = normalizeAccountName(name);
    return this.mutate((document) => {
      const index = document.accounts.findIndex((entry) => entry.name === name);
      if (index < 0) throw new Error("Account not found.");
      document.accounts.splice(index, 1);
    });
  }
}
