export type CacheSnap = {
  hasCache: boolean
  isWarm: boolean
  expiresAt?: number
  ttl: '5m' | '1h'
  recacheTokens?: number
  causes?: string[]
  /** Share of the last main-loop turn's input served from cache, 0-100. */
  hitPct?: number
  now: number
}

declare module 'claude-code' {
  interface PluginState {
    'cache-meter': { snap: Shaped<CacheSnap>; isHidden: boolean }
  }
}
