import { createMockClient } from './mock'
import { createRealClient } from './real'
import type { WaClient } from './types'

export function createClient(): WaClient {
  return window.WPP ? createRealClient() : createMockClient()
}

export type { Chat, Me, Message, WaClient } from './types'
