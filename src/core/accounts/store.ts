import { normalizeBaseUrl } from "../rest/url.js";
import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomBytes, randomUUID, createCipheriv, createDecipheriv } from "node:crypto";
import { resolveAccountDirectory } from "./paths.js";

/** 保存在内存中的完整 WordPress 连接凭据。 */
export interface StoredClient {
  /** client 名称。 */
  name: string;
  /** WordPress 站点地址。 */
  siteUrl: string;
  /** WordPress 用户名。 */
  username: string;
  /** WordPress 应用密码。 */
  appPassword: string;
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
  /** 指定账号文件目录，默认使用系统用户配置目录。 */
  directory?: string;
}

/** 已加密的密码字段，所有字节均按小写十六进制存储。 */
interface EncryptedPassword {
  /** 每次加密独立生成的 96 位随机数。 */
  nonce: string;
  /** 用于验证密文完整性的 128 位认证标签。 */
  tag: string;
  /** 非空密码密文。 */
  ciphertext: string;
}

/** 本地账号文件只接受第一版加密格式。 */
interface AccountDocument {
  /** 账号格式版本。 */
  version: 1;
  /** 保留连接信息和密文，禁止存储明文密码。 */
  accounts: Array<
    PublicClient & {
      /** WordPress 登录名。 */
      username: string;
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
function normalizeStoredClient(client: StoredClient): StoredClient {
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

/** 使用 AES-256-GCM 加密，并将账号名称及字段绑定到认证数据。 */
function encrypt(value: string, key: Buffer, identity: string): EncryptedPassword {
  if (!value.trim()) throw new Error("Enter an application password.");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(identity));
  return {
    nonce: nonce.toString("hex"),
    ciphertext: Buffer.concat([cipher.update(value, "utf8"), cipher.final()]).toString("hex"),
    tag: cipher.getAuthTag().toString("hex"),
  };
}

/** 验证密文完整性并解密；错误信息不包含密钥或密码。 */
function decrypt(value: EncryptedPassword, key: Buffer, identity: string): string {
  try {
    const cipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.nonce, "hex"));
    cipher.setAAD(Buffer.from(identity));
    cipher.setAuthTag(Buffer.from(value.tag, "hex"));
    return Buffer.concat([cipher.update(Buffer.from(value.ciphertext, "hex")), cipher.final()]).toString("utf8");
  } catch {
    throw new Error(
      "Could not decrypt the application password. Check that the key matches the account file and that the file is intact.",
    );
  }
}

/** 以独立 JSON 文件存储账号；仅在内部取用账号时解密密码。 */
export class ConfigStore {
  /** 账号与密钥文件所在目录。 */
  private readonly directory: string;

  /** 创建文件存储器，不读取或迁移任何旧配置。 */
  constructor({ directory = resolveAccountDirectory() }: ConfigStoreOptions = {}) {
    this.directory = resolve(directory);
  }

  /** 通过同目录临时文件原子替换，临时文件中只包含密文。 */
  private async write(document: AccountDocument): Promise<void> {
    const temporary = join(this.directory, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(document, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      await rename(temporary, join(this.directory, "accounts.json"));
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }

  /** 只读加载账号，避免首次列表请求创建密钥或用空文档覆盖并发保存的账号。 */
  private async read(): Promise<{ document: AccountDocument; key: Buffer | null }> {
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
    const key = document.accounts.length ? await this.readKey(false) : null;
    return { document, key };
  }

  /** 仅在保存首个账号时允许创建缺失的密钥，已有密钥必须复用并验证长度。 */
  private async readKey(allowCreate: boolean): Promise<Buffer> {
    let key: Buffer;
    try {
      key = await readFile(join(this.directory, "accounts.key"));
    } catch (error) {
      if (!hasCode(error, "ENOENT")) throw new Error("Could not read the account encryption key.");
      if (!allowCreate)
        throw new Error(
          "The account encryption key is missing. Restore the original accounts.key file to access saved accounts.",
        );
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      key = randomBytes(32);
      await writeFile(join(this.directory, "accounts.key"), key, { flag: "wx", mode: 0o600 });
    }
    if (key.length !== 32) throw new Error("Invalid encryption key format. The original key was left unchanged.");
    return key;
  }

  /** 返回名称与地址，不解密密码。 */
  async listClients(): Promise<PublicClient[]> {
    return (await this.read()).document.accounts
      .map(({ name, siteUrl }) => ({ name, siteUrl }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 为前端返回账号及密码设置状态，不返回密文或明文密码。 */
  async listClientsForConfiguration(): Promise<ConfigurationClient[]> {
    return (await this.read()).document.accounts
      .map(({ name, siteUrl, username }) => ({ name, siteUrl, username, passwordSet: true }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 新增账号或编辑指定原名称；重名和不存在的编辑目标均报错。 */
  async saveClient(client: StoredClient, originalName?: string): Promise<PublicClient> {
    client = normalizeStoredClient(client);
    if (originalName !== undefined) originalName = normalizeAccountName(originalName);
    const { document, key } = await this.read();
    const index = originalName === undefined ? -1 : document.accounts.findIndex((entry) => entry.name === originalName);
    if (originalName !== undefined && index < 0) throw new Error("Client not found.");
    if (document.accounts.some((entry, position) => entry.name === client.name && position !== index))
      throw new Error("Client already exists.");
    const entry = {
      name: client.name,
      siteUrl: client.siteUrl,
      username: client.username,
      app_password: encrypt(client.appPassword, key ?? (await this.readKey(true)), `${client.name}:app_password`),
    };
    if (index < 0) document.accounts.push(entry);
    else document.accounts[index] = entry;
    if (!isAccountDocument(document)) throw new Error("Invalid account details.");
    await this.write(document);
    return { name: client.name, siteUrl: client.siteUrl };
  }

  /** 内部取用账号时解密，不缓存明文密码。 */
  async getClient(name: string): Promise<StoredClient | null> {
    name = normalizeAccountName(name);
    const { document, key } = await this.read();
    const entry = document.accounts.find((entry) => entry.name === name);
    if (!entry || !key) return null;
    return {
      name: entry.name,
      siteUrl: entry.siteUrl,
      username: entry.username,
      appPassword: decrypt(entry.app_password, key, `${name}:app_password`),
    };
  }

  /** 删除指定账号，保留其他记录的密文。 */
  async removeClient(name: string): Promise<void> {
    name = normalizeAccountName(name);
    const { document } = await this.read();
    const index = document.accounts.findIndex((entry) => entry.name === name);
    if (index < 0) throw new Error("Client not found.");
    document.accounts.splice(index, 1);
    await this.write(document);
  }
}

/** 受令牌保护的本地配置界面可以读取的连接资料。 */
export interface ConfigurationClient extends PublicClient {
  /** WordPress 登录用户名。 */
  username: string;
  /** 是否已设置 WordPress 应用密码。 */
  passwordSet: boolean;
}
