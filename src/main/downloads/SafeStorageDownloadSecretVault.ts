import { safeStorage } from 'electron'
import type { DownloadSecretVault } from './DownloadRepository'

const PREFIX = 'safe-storage:v1:'

/**
 * Encrypts private download metadata using the operating system's
 * credential protection through Electron safeStorage.
 */
export class SafeStorageDownloadSecretVault implements DownloadSecretVault {
  private constructor() {}

  static async create(): Promise<SafeStorageDownloadSecretVault> {
    const available = await safeStorage.isAsyncEncryptionAvailable()

    if (!available) {
      throw new Error('OS-backed download encryption is unavailable')
    }

    // Never accept Linux's insecure basic_text storage backend.
    if (
      process.platform === 'linux' &&
      safeStorage.getSelectedStorageBackend() === 'basic_text'
    ) {
      throw new Error('Insecure basic_text encryption backend is not supported')
    }

    return new SafeStorageDownloadSecretVault()
  }

  async encrypt(plaintext: string): Promise<string> {
    if (typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new Error('Cannot encrypt an empty secret')
    }

    const encrypted = await safeStorage.encryptStringAsync(plaintext)

    return PREFIX + encrypted.toString('base64')
  }

  async decrypt(ciphertext: string): Promise<string> {
    if (!ciphertext.startsWith(PREFIX)) {
      throw new Error('Unsupported or invalid encrypted secret format')
    }

    const encoded = ciphertext.slice(PREFIX.length)
    const encrypted = Buffer.from(encoded, 'base64')

    if (
      encrypted.length === 0 ||
      encrypted.toString('base64') !== encoded
    ) {
      throw new Error('Invalid encrypted secret encoding')
    }

    const decrypted = await safeStorage.decryptStringAsync(encrypted)

    if (decrypted.shouldReEncrypt) {
      const refreshed = await safeStorage.decryptStringAsync(encrypted)
      return refreshed.result
    }

    return decrypted.result
  }
}
