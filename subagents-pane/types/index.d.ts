export type AgentRow = {
  id: string
  type: string
  description: string
  model?: string
  status: string
  parentId?: string
  startTime: number
  endTime?: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  usd: number
  hasUnknownPrice: boolean
  /** Latest progress summary, when it differs from description. */
  progress?: string
  /** Tail of the agent's last turn answer. */
  answer?: string
  /** Last token readings, about five seconds apart, for a sparkline. */
  samples?: number[]
}

export type View = {
  rows: AgentRow[]
  sessionUsd?: number
  now: number
}

declare module 'claude-code' {
  interface PluginState {
    'subagents-pane': { view: Shaped<View>; open: Shaped<string[]> }
  }
}
