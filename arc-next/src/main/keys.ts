import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { ApiProvider } from "../shared/domain.ts";
import type { KeyStatus } from "../shared/ipc.ts";

/** Electron's safeStorage in the app: encrypted with a password that macOS keeps in the login keychain. */
export interface Vault { available(): Promise<boolean>; encrypt(text: string): Promise<Buffer>; decrypt(data: Buffer): Promise<string> }
const File = z.object({ deepseek: z.base64().optional(), gemini: z.base64().optional() });

/** Encrypted keys in one small file, next to the database but never in it. Error messages never include what was being saved. */
export class KeyStore {
  private readonly path: string;
  private readonly vault: Vault;
  constructor(path: string, vault: Vault) { this.path = path; this.vault = vault; }

  private load(): z.infer<typeof File> {
    let text: string;
    try { text = readFileSync(this.path, "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return {}; throw error; }
    // A damaged file means the keys are gone; the author enters them again.
    try { return File.parse(JSON.parse(text)); } catch { return {}; }
  }
  private save(value: z.infer<typeof File>): void {
    const next = `${this.path}.tmp`;
    writeFileSync(next, JSON.stringify(value), { mode: 0o600 });
    chmodSync(next, 0o600);
    renameSync(next, this.path);
  }
  status(): KeyStatus { const { deepseek, gemini } = this.load(); return { deepseek: deepseek !== undefined, gemini: gemini !== undefined }; }
  async set(provider: ApiProvider, key: string): Promise<KeyStatus> {
    if (!(await this.vault.available())) throw new Error("macOS 钥匙串现在不可用，key 没有保存");
    const data = await this.vault.encrypt(key).catch(() => { throw new Error("macOS 钥匙串拒绝了加密，key 没有保存"); });
    this.save({ ...this.load(), [provider]: data.toString("base64") });
    return this.status();
  }
  remove(provider: ApiProvider): KeyStatus {
    const value = this.load();
    delete value[provider];
    this.save(value);
    return this.status();
  }
  async get(provider: ApiProvider): Promise<string | null> {
    const data = this.load()[provider];
    if (data === undefined) return null;
    return this.vault.decrypt(Buffer.from(data, "base64")).catch(() => { throw new Error("macOS 钥匙串没有允许读取，请重试并选择“允许”，或在设置里重新填写"); });
  }
}
