/**
 * Encrypts the stored YouTube connection (the refresh token) with AES-256-GCM. The key is YOUTUBE_TOKEN_ENCRYPTION_KEY
 * (64 hex characters, server only). Values are never logged, and a wrong key or a changed value fails to decrypt.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 'v1'

function key(): Buffer {
  const hex = process.env.YOUTUBE_TOKEN_ENCRYPTION_KEY?.trim() ?? ''
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('YOUTUBE_TOKEN_ENCRYPTION_KEY is missing or not 64 hex characters.')
  return Buffer.from(hex, 'hex')
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv.toString('base64'), tag.toString('base64'), body.toString('base64')].join(':')
}

export function decryptSecret(sealed: string): string {
  const [version, iv, tag, body] = sealed.split(':')
  if (version !== VERSION || !iv || !tag || !body) throw new Error('The stored YouTube connection is not readable.')
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8')
}
