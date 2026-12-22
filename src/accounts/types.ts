import type { WordPressClient, WordPressClientOptions } from "@jellydai/wp-ts-sdk/client";

/** 本地账号摘要，不包含应用密码及其密文。 */
export interface Account {
  /** 在当前目录中唯一的账号名称。 */
  name: string;
  /** WordPress 站点根地址。 */
  siteUrl: string;
  /** WordPress 登录用户名。 */
  username: string;
}

/** 新增本地账号时需要的完整连接信息。 */
export interface CreateAccountInput extends Account {
  /** 用于 WordPress 身份验证的应用密码。 */
  appPassword: string;
}

/** 更新账号时仅传入需要修改的字段，切换站点或用户名时必须提供新密码。 */
export type UpdateAccountInput = Partial<CreateAccountInput>;

/** 本地账号管理器的初始化选项。 */
export interface AccountManagerOptions {
  /** 账号文件所在目录，默认使用系统用户配置目录下的 wp-api。 */
  directory?: string;
}

/** 从账号创建客户端时允许覆盖的通信选项，身份由已保存的账号决定。 */
export interface AccountClientOptions extends Omit<WordPressClientOptions, "authentication" | "name" | "baseUrl"> {
  /** 可选的临时站点地址，必须与账号保存的地址同源。 */
  siteUrl?: string;
}

/** 管理本地连接配置，所有操作均不访问远程站点。 */
export interface AccountManager {
  /** 使用当前保存的身份创建独立客户端，后续账号变更不影响该实例。 */
  createClient(name: string, options?: AccountClientOptions): Promise<WordPressClient>;
  /** 新增账号，名称已存在时拒绝覆盖。 */
  create(input: CreateAccountInput): Promise<Account>;
  /** 按名称查找账号，未找到时返回空值。 */
  get(name: string): Promise<Account | null>;
  /** 按名称升序返回所有账号摘要。 */
  list(): Promise<Account[]>;
  /** 局部更新指定账号，允许修改名称。 */
  update(name: string, patch: UpdateAccountInput): Promise<Account>;
  /** 删除本地连接配置，账号不存在时抛出错误。 */
  remove(name: string): Promise<void>;
}
