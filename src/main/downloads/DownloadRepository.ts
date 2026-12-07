import type { DownloadRecord } from './DownloadTypes'

/** Encrypts private metadata before it reaches persistent storage. */
export interface DownloadSecretVault {
  encrypt(plaintext: string): Promise<string>
  decrypt(ciphertext: string): Promise<string>
}

/** Main-process persistent repository contract. */
export interface DownloadRepository {
  list(): Promise<DownloadRecord[]>
  get(id: string): Promise<DownloadRecord | null>
  upsert(record: DownloadRecord): Promise<void>
  remove(id: string): Promise<void>
  close(): Promise<void>
}
