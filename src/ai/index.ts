import { ClaudeAIProvider } from './live'
import { MockAIProvider } from './mock'
import type { AIProvider } from './types'

export const AI_KEY_STORAGE = 'flowbuild.aiKey'

export function getStoredKey(): string {
  try {
    return localStorage.getItem(AI_KEY_STORAGE) ?? ''
  } catch {
    return ''
  }
}

export function createProvider(apiKey: string): AIProvider {
  return apiKey.trim() && !import.meta.env.VITE_HOSTED ? new ClaudeAIProvider(apiKey.trim()) : new MockAIProvider()
}
