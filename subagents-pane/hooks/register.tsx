import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, Register } from 'claude-code'

import type { AgentRow, View } from '../types'

const PANE = 'subagents'
const TITLE = 'Subagents'
const TICK_MS = 1000
const ENDED = new Set(['completed', 'failed', 'killed'])
const PREVIEW_CHARS = 600

const view = atom({ plugin: 'subagents-pane', key: 'view' } as const, { rows: [], now: 0 }, {
  shape: 'view-1',
})
const openIds = atom({ plugin: 'subagents-pane', key: 'open' } as const, [], { shape: 'open-1' })

function toRow(a: AgentInfo, prev: AgentRow | undefined, now: number): AgentRow {
  const u = (a.usage ?? []).reduce(
    (s, x) => ({
      input: s.input + x.input_tokens,
      cacheRead: s.cacheRead + x.cache_read_input_tokens,
      cacheWrite: s.cacheWrite + x.cache_creation_input_tokens,
      output: s.output + x.output_tokens,
    }),
    { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  )
  const isEnded = ENDED.has(a.status)

  return {
    id: a.id,
    type: a.type,
    description: a.description,
    model: a.model ?? a.lastRequest?.model ?? prev?.model,
    status: a.status,
    parentId: a.parentId,
    startTime: a.startTime,
    endTime: isEnded ? (prev?.endTime ?? now) : undefined,
    ...u,
    usd: a.cost?.usd ?? 0,
    hasUnknownPrice: a.cost?.hasUnknownPrice === true,
    progress: a.label && a.label !== a.description ? a.label : prev?.progress,
    answer: prev?.answer,
    samples: a.tokenSamples.length > 0 ? [...a.tokenSamples] : prev?.samples,
  }
}

async function refresh($: EngineInterface) {
  const [agents, usage, now] = await Promise.all([
    $.agent.list(),
    $.session.usage(),
    $.clock.now(),
  ])
  await update($, view, old => {
    const byId = new Map(old.rows.map(r => [r.id, r]))
    for (const a of agents) byId.set(a.id, toRow(a, byId.get(a.id), now))
    // Rows the engine dropped stay; one that vanished mid-run is closed now.
    for (const [id, r] of byId) {
      const isListed = agents.some(a => a.id === id)
      if (!isListed && r.endTime === undefined) byId.set(id, { ...r, endTime: now, status: ENDED.has(r.status) ? r.status : 'completed' })
    }
    const rows = [...byId.values()].sort((a, b) => a.startTime - b.startTime).slice(-100)
    const next: View = { rows, sessionUsd: usage.cost?.usd, now }
    const isRunning = rows.some(r => r.endTime === undefined)
    // Skip the redraw when nothing moved and no clock is ticking.
    const same =
      !isRunning &&
      JSON.stringify({ ...old, now: 0 }) === JSON.stringify({ ...next, now: 0 })

    return same ? old : next
  })
}

function toggle($: EngineInterface, id: string) {
  return update($, openIds, ids =>
    ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id].slice(-20),
  )
}

async function stop($: EngineInterface, r: AgentRow) {
  const res = await $.tool.call({ tool: 'TaskStop', task_id: r.id })
  const failed = 'deny' in res && res.deny !== undefined
  await $.ui.toast(failed ? `Stop refused: ${String(res.deny)}` : `Stopped ${r.type}: ${r.description}`)
  await refresh($)
}

const fmtTok = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`

const fmtUsd = (n: number) => (n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`)

const fmtDur = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

const shortModel = (m?: string) => (m ? m.replace(/^claude-/, '') : '—')

type Tone = { color: string; label: string; glyph: string }
const TONE: Record<string, Tone> = {
  pending: { color: 'inactive', label: 'queued', glyph: '○' },
  running: { color: 'claude', label: 'running', glyph: '●' },
  waiting: { color: 'warning', label: 'waiting', glyph: '◐' },
  idle: { color: 'warning', label: 'idle', glyph: '◐' },
  completed: { color: 'success', label: 'done', glyph: '✓' },
  failed: { color: 'error', label: 'failed', glyph: '✗' },
  killed: { color: 'inactive', label: 'stopped', glyph: '■' },
}
const toneOf = (status: string): Tone =>
  TONE[status] ?? { color: 'inactive', label: status, glyph: '·' }

// Raw colors for SVG, which cannot read theme keys.
const HEX: Record<string, string> = {
  claude: '#d97757',
  success: '#4fb88a',
  warning: '#e0a84e',
  error: '#e66a75',
  inactive: '#9a9a9a',
}

// A rounded slim track for graphical surfaces.
function barSvg(frac: number, tone: string, height = 4, title?: string): string {
  const pct = Math.max(0, Math.min(1, frac)) * 100
  const fill = HEX[tone] ?? HEX.claude
  const r = height / 2
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="${height}" viewBox="0 0 100 ${height}" preserveAspectRatio="none">` +
    (title ? `<title>${title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}</title>` : '') +
    `<rect x="0" y="0" width="100" height="${height}" rx="${r}" fill="rgba(128,128,128,0.22)"/>` +
    (pct > 0 ? `<rect x="0" y="0" width="${Math.max(pct, 1.5)}" height="${height}" rx="${r}" fill="${fill}"/>` : '') +
    `</svg>`
  )
}

function hairlineSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="1" viewBox="0 0 100 1" preserveAspectRatio="none"><rect x="0" y="0" width="100" height="1" fill="rgba(128,128,128,0.25)"/></svg>`
}

const SPARK = '▁▂▃▄▅▆▇█'
function sparkline(samples: readonly number[] | undefined): string {
  if (!samples || samples.length < 2) return ''
  const lo = Math.min(...samples)
  const hi = Math.max(...samples)
  const span = hi - lo || 1
  return samples
    .map(v => SPARK[Math.min(7, Math.floor(((v - lo) / span) * 7.999))] ?? '▁')
    .join('')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'subagents',
      description: 'Open the subagents pane: model, tokens, cost and time per subagent',
    })
    void $.ui.open({ id: PANE, title: TITLE })
    await refresh($)
    $.clock.every(TICK_MS, () => void refresh($))

    return next(e)
  })

  on('command.run', { command: 'subagents' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })

    return { text: 'Subagents pane opened.' }
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const id = e.agentId
    if (id !== undefined && e.answer) {
      const answer = e.answer.slice(-4000)
      await update($, view, old => ({
        ...old,
        rows: old.rows.map(r => (r.id === id ? { ...r, answer } : r)),
      }))
    }

    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Button } = table
    const Svg = 'Svg' in table && e.surface !== 'terminal' ? table.Svg : undefined
    const { rows, sessionUsd, now } = await read($, view)
    const open = await read($, openIds)
    const cols = Math.max(24, (e.viewport?.columns ?? 44) - 4)

    // A slim track: SVG where the surface draws it, else a run of cells.
    // `px` is the graphical width (absent: the whole row), `cells` the terminal's.
    const bar = (frac: number, cells: number, color: string, px?: number) => {
      if (Svg) {
        return (
          <Box width={px ?? '100%'}>
            <Svg source={barSvg(frac, color, 4)} alt={`${Math.round(frac * 100)}%`} height={4} width={px} />
          </Box>
        )
      }
      const n = Math.max(0, Math.min(cells, Math.round(frac * cells)))
      return (
        <Box flexDirection="row">
          <Text color={color}>{'━'.repeat(n)}</Text>
          <Text color="subtle">{'━'.repeat(cells - n)}</Text>
        </Box>
      )
    }

    const total = rows.reduce(
      (s, r) => ({
        input: s.input + r.input + r.cacheRead + r.cacheWrite,
        output: s.output + r.output,
        usd: s.usd + r.usd,
        ms: s.ms + ((r.endTime ?? now) - r.startTime),
      }),
      { input: 0, output: 0, usd: 0, ms: 0 },
    )
    const running = rows.filter(r => r.endTime === undefined).length
    const share = sessionUsd && sessionUsd > 0 ? Math.min(1, total.usd / sessionUsd) : undefined
    const room = Math.max(1, Math.floor(((e.viewport?.rows ?? 30) - 6) / 4))
    const shown = rows.slice(-room).reverse()

    return (
      <Box flexDirection="column" paddingX={1} gap={1}>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text weight="semibold">Subagents</Text>
          {running > 0 ? (
            <Text backgroundColor="claude" color="inverseText" weight="semibold">
              {` ● ${running} live `}
            </Text>
          ) : (
            <Text dimColor>all idle</Text>
          )}
        </Box>

        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            <Text size="caption" dimColor>
              agents{' '}
            </Text>
            <Text weight="semibold" tabular>
              {rows.length}
            </Text>
          </Text>
          <Text>
            <Text size="caption" dimColor>
              cost{' '}
            </Text>
            <Text weight="semibold" tabular>
              ≈{fmtUsd(total.usd)}
            </Text>
          </Text>
          <Text>
            <Text size="caption" dimColor>
              time{' '}
            </Text>
            <Text weight="semibold" tabular>
              {fmtDur(total.ms)}
            </Text>
          </Text>
        </Box>

        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between">
            <Text dimColor size="caption">
              tokens ↓{fmtTok(total.input)} ↑{fmtTok(total.output)}
            </Text>
            {share !== undefined && (
              <Text dimColor size="caption" tabular>
                {Math.round(share * 100)}% of session ≈{fmtUsd(sessionUsd ?? 0)}
              </Text>
            )}
          </Box>
          {share !== undefined && bar(share, cols, 'claude')}
        </Box>

        {rows.length === 0 && (
          <Box borderStyle="round" borderColor="subtle" paddingX={1} justifyContent="center">
            <Text dimColor>No subagents yet: they show up here as they start.</Text>
          </Box>
        )}

        <Box flexDirection="column" rowGap={1}>
          {shown.map((r, i) => {
            const tone = toneOf(r.endTime !== undefined && !ENDED.has(r.status) ? 'completed' : r.status)
            const isDone = r.endTime !== undefined
            const isOpen = open.includes(r.id)
            const cached = r.input + r.cacheRead + r.cacheWrite
            const hit = cached > 0 ? r.cacheRead / cached : 0
            const hitPct = Math.round(hit * 100)
            const hitTone = hit >= 0.7 ? 'success' : hit >= 0.3 ? 'warning' : 'error'
            const hitTitle = `Cache hit: ${hitPct}% of this agent's input was read from the prompt cache (cheaper). Green ≥70%, yellow 30–70%, red <30%.`
            const spark = isDone ? '' : sparkline(r.samples)
            const preview = (isDone ? (r.answer ?? r.progress) : (r.progress ?? r.answer)) ?? ''
            const clipped =
              preview.length > PREVIEW_CHARS ? `…${preview.slice(-PREVIEW_CHARS)}` : preview

            return (
              <Box key={`wrap-${r.id}`} flexDirection="column" gap={1}>
                {i > 0 &&
                  (Svg ? (
                    <Box key={`sep-${r.id}`} width="100%">
                      <Svg source={hairlineSvg()} alt="" height={1} />
                    </Box>
                  ) : (
                    <Box key={`sep-${r.id}`}>
                      <Text color="subtle">{'─'.repeat(cols)}</Text>
                    </Box>
                  ))}
              <Box key={`card-${r.id}`} flexDirection="column">
                <Box flexDirection="row" justifyContent="space-between" alignItems="center">
                  <Box flexDirection="row" gap={1} alignItems="center">
                    <Text color={tone.color}>{tone.glyph}</Text>
                    <Button
                      key={`row-${r.id}`}
                      plain
                      label={`${isOpen ? '▾' : '▸'} ${r.type}${r.parentId ? ' ↳' : ''}`}
                      onPress={() => toggle($, r.id)}
                    />
                  </Box>
                  <Text weight="semibold" size="caption" tabular dimColor={isDone}>
                    ≈{fmtUsd(r.usd)}
                    {r.hasUnknownPrice ? '*' : ''}
                  </Text>
                </Box>
                <Text dimColor size="caption" wrap="truncate-end">
                  {r.description}
                </Text>
                <Box flexDirection="row" alignItems="center" columnGap={3}>
                  <Box flexShrink={0}>
                    <Text color="suggestion" size="caption" tabular>
                      {shortModel(r.model)}
                    </Text>
                  </Box>
                  <Box flexShrink={0}>
                    <Text size="caption" tabular dimColor>
                      {`⏱ ${fmtDur((r.endTime ?? now) - r.startTime)}`}
                    </Text>
                  </Box>
                  <Box flexShrink={0}>
                    <Text size="caption" tabular dimColor>
                      {`↓${fmtTok(cached)} ↑${fmtTok(r.output)}`}
                    </Text>
                  </Box>
                  <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
                    <Text dimColor size="caption">
                      cache
                    </Text>
                    <Box flexShrink={0}>
                      {Svg ? (
                        <Svg
                          source={barSvg(hit, hitTone, 4, hitTitle)}
                          alt={`cache hit ${hitPct}%`}
                          width={36}
                          height={4}
                          isInteractive
                        />
                      ) : (
                        bar(hit, 6, hitTone)
                      )}
                    </Box>
                    <Box flexShrink={0}>
                      <Text size="caption" tabular color={hitTone}>
                        {hitPct}%
                      </Text>
                    </Box>
                  </Box>
                  {spark !== '' && (
                    <Box flexShrink={0}>
                      <Text color={tone.color} size="caption">
                        {spark}
                      </Text>
                    </Box>
                  )}
                </Box>

                {isOpen && (
                  <Box flexDirection="column" borderStyle="single" borderColor="subtle" paddingX={1}>
                    <Text dimColor size="caption">
                      {isDone ? 'ANSWER' : 'PROGRESS'}
                    </Text>
                    <Text>{clipped || '(nothing yet)'}</Text>
                    <Box flexDirection="row" gap={1} marginTop={1}>
                      <Button
                        key={`view-${r.id}`}
                        label="Open transcript"
                        variant="secondary"
                        onPress={() => $.ui.view({ agentId: r.id })}
                      />
                      {!isDone && (
                        <Button key={`stop-${r.id}`} label="■ Stop" onPress={() => stop($, r)} />
                      )}
                    </Box>
                  </Box>
                )}
              </Box>
              </Box>
            )
          })}
        </Box>

        {rows.length > shown.length && (
          <Text dimColor size="caption">
            + {rows.length - shown.length} older
          </Text>
        )}
      </Box>
    )
  })
}
