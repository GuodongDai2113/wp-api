import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

/** 已加密的密码字段，所有字节均按小写十六进制存储。 */
export interface EncryptedPassword {
  /** 每次加密独立生成的 96 位随机数。 */
  nonce: string;
  /** 用于验证密文完整性的 128 位认证标签。 */
  tag: string;
  /** 非空密码密文。 */
  ciphertext: string;
}

/** 使用 AES-256-GCM 加密，并将账号名称及字段绑定到认证数据。 */
export function encrypt(value: string, key: Buffer, identity: string): EncryptedPassword {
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
export function decrypt(value: EncryptedPassword, key: Buffer, identity: string): string {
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

/** 仅在保存首个账号时允许创建缺失的密钥，已有密钥必须复用并验证长度。 */
export async function readKey(directory: string, allowCreate: boolean): Promise<Buffer> {
  let key: Buffer;
  try {
    key = await readFile(join(directory, "accounts.key"));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw new Error("Could not read the account encryption key.", { cause: error });
    if (!allowCreate)
      throw new Error(
        "The account encryption key is missing. Restore the original accounts.key file to access saved accounts.",
        { cause: error },
      );
    key = randomBytes(32);
    await writeFile(join(directory, "accounts.key"), key, { flag: "wx", mode: 0o600 });
  }
  if (key.length !== 32) throw new Error("Invalid encryption key format. The original key was left unchanged.");
  return key;
}
