import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { CacheSnap } from '../types'

const TICK_MS = 1000
const WARN_MS = 30_000
// Cache write is 1.25x base input (5m) or 2x (1h); a cache read is 0.1x.
const COLD_FACTOR = { '5m': 12.5, '1h': 20 } as const

const snap = atom(
  { plugin: 'cache-meter', key: 'snap' } as const,
  { hasCache: false, isWarm: false, ttl: '5m', now: 0 },
  { shape: 'snap-1' },
)
const isHidden = atom({ plugin: 'cache-meter', key: 'isHidden' } as const, false)

// The expiry we already warned about, so one window warns once.
let warnedFor: number | undefined

async function refresh($: EngineInterface) {
  const [usage, now] = await Promise.all([$.session.usage(), $.clock.now()])
  const pc = usage.promptCache
  const left = pc?.expiresAt === undefined ? 0 : pc.expiresAt - now

  if (pc?.isWarm && pc.expiresAt !== undefined && left > 0 && left <= WARN_MS && warnedFor !== pc.expiresAt) {
    warnedFor = pc.expiresAt
    await $.ui.toast(`Prompt cache expires in ${Math.ceil(left / 1000)}s`)
  }

  await update($, snap, old => {
    const next: CacheSnap = {
      ...old,
      hasCache: pc !== undefined,
      isWarm: pc !== undefined && pc.isWarm && left > 0,
      expiresAt: pc?.expiresAt,
      ttl: pc?.ttl ?? old.ttl,
      recacheTokens: pc?.recacheTokens ?? old.recacheTokens,
      causes: pc?.lastMissCauses ? [...pc.lastMissCauses] : undefined,
      now,
    }
    // Only a warm cache ticks; a cold one redraws when something changed.
    const same = !next.isWarm && JSON.stringify({ ...old, now: 0 }) === JSON.stringify({ ...next, now: 0 })

    return same ? old : next
  })
}

const fmtTok = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`

const fmtLeft = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(s / 60)
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(s % 60).padStart(2, '0')}`
}

const HEX = { success: '#4fb88a', warning: '#e0a84e', error: '#e66a75' } as const

function barSvg(frac: number, tone: string, height = 3): string {
  const color = HEX[tone as keyof typeof HEX] ?? HEX.success
  const fill = frac > 0 ? `<rect width="${Math.max(frac * 100, 1.5)}" height="${height}" rx="${height / 2}" fill="${color}"/>` : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="${height}" viewBox="0 0 100 ${height}" preserveAspectRatio="none"><rect width="100" height="${height}" rx="${height / 2}" fill="rgba(128,128,128,0.22)"/>${fill}</svg>`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'cache-meter',
      description: 'Show or hide the prompt-cache band above the prompt',
    })
    await refresh($)
    $.clock.every(TICK_MS, () => void refresh($))

    return next(e)
  })

  on('command.run', { command: 'cache-meter' }, async $ => {
    const hidden = !(await read($, isHidden))
    await update($, isHidden, () => hidden)

    return { text: hidden ? 'Cache meter hidden.' : 'Cache meter shown.' }
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const u = e.usage
    if (e.agentId === undefined && u) {
      const total = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
      const hitPct = total > 0 ? Math.round((u.cache_read_input_tokens / total) * 100) : undefined
      await update($, snap, old => ({ ...old, hitPct }))
    }
    await refresh($)

    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snap)
    if (e.props.hasSurvey || !s.hasCache || (await read($, isHidden))) {
      return next(e)
    }

    const table = $.ui.resolve(e)
    const { Box, Text } = table
    const Svg = 'Svg' in table && e.surface !== 'terminal' ? table.Svg : undefined
    const tok = s.recacheTokens !== undefined ? fmtTok(s.recacheTokens) : '?'
    const cols = e.viewport?.columns ?? 80
    const isWarm = s.isWarm && s.expiresAt !== undefined
    const left = isWarm ? (s.expiresAt ?? 0) - s.now : 0
    const isSoon = isWarm && left <= WARN_MS * 2
    const tone = !isWarm ? 'error' : isSoon ? 'warning' : 'success'
    const ttlMs = s.ttl === '1h' ? 3_600_000 : 300_000
    const trackW = cols >= 100 ? 24 : cols >= 70 ? 14 : 0
    const frac = Math.max(0, Math.min(1, left / ttlMs))
    const filled = Math.round(frac * trackW)

    const cause = s.causes && s.causes.length > 0 ? s.causes.join(', ') : undefined

    const label = (
      <Text size="caption" tabular wrap="truncate-end">
        <Text color={tone}>{isWarm ? '●' : '○'}</Text>
        {isWarm ? (
          <Text dimColor={!isSoon} color={isSoon ? 'warning' : undefined}>
            {' '}
            cache {fmtLeft(left)}
          </Text>
        ) : (
          <Text dimColor> cache cold</Text>
        )}
      </Text>
    )

    const track = !isWarm ? null : Svg ? (
      <Box flexShrink={0} width={48}>
        <Svg source={barSvg(frac, tone, 3)} alt={`cache ${fmtLeft(left)} left`} width={48} height={3} />
      </Box>
    ) : (
      trackW > 0 && (
        <Box flexShrink={0} flexDirection="row">
          {isSoon ? (
            <Text color={tone}>{'━'.repeat(filled)}</Text>
          ) : (
            <Text color={tone} dimColor>
              {'━'.repeat(filled)}
            </Text>
          )}
          <Text color="subtle">{'━'.repeat(trackW - filled)}</Text>
        </Box>
      )
    )

    const details = isWarm ? (
      <Text dimColor size="caption" wrap="truncate-end">
        {s.ttl} · {tok} cached{s.hitPct !== undefined ? ` · ${s.hitPct}% hit` : ''}
        {isSoon ? <Text color="warning"> · send soon</Text> : null}
      </Text>
    ) : (
      <Text dimColor size="caption" wrap="truncate-end">
        next send re-writes {tok} tok · <Text color="error">≈{COLD_FACTOR[s.ttl]}×</Text>
        {cause !== undefined ? ` · ${cause}` : ''}
      </Text>
    )

    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Box flexShrink={0}>{label}</Box>
        {track}
        {details}
      </Box>
    )
  })
}
