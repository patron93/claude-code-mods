# claude-code-mods

Two mods for [Claude Code](https://claude.com/claude-code): a side pane that tracks every subagent, and a one-line prompt-cache meter above the prompt. Both run in the terminal and the desktop app.

## subagents-pane

![Subagents pane](screenshots/subagents-pane.png)

A side pane listing every subagent of the session:

- **Header:** agent count, live pill while any run, total estimated cost and summed run time, and what share of the session's cost went to subagents.
- **Per agent:** status (running, done, failed, stopped), type, task description, model, run time, input/output tokens, estimated cost, and a prompt-cache hit bar (hover it for what it means).
- **Running agents** get a sparkline of their token use.
- **Click a row** to expand it: the latest progress summary or the final answer, an **Open transcript** button, and **Stop** for running agents.
- Finished agents stay listed after Claude Code drops them.

Opens by itself at session start; `/subagents` reopens it.

Costs are client-side estimates at API list prices, not your bill; on a subscription, usage inside the plan isn't charged in dollars.

## cache-meter

![Cache meter](screenshots/cache-meter.png)

One quiet line above the prompt:

- **Warm:** a dot, the time left before the prompt cache expires, a countdown bar, the TTL (5m / 1h), how many tokens are cached, and how much of the last turn's input came from cache.
- **Soon:** turns amber in the last minute and toasts 30 seconds before expiry.
- **Cold:** how many tokens the next send writes to the cache again, and how much more that costs than a warm send (≈12.5× on a 5-minute cache, ≈20× on a 1-hour one: a cache write costs 1.25× / 2× base input, a cache read 0.1×), plus the miss cause when Claude Code knows it.

`/cache-meter` hides or shows it.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install subagents-pane --marketplace patron93/claude-code-mods
/plugin install cache-meter --marketplace patron93/claude-code-mods
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```bash
claude plugin marketplace add patron93/claude-code-mods
claude plugin install subagents-pane@patron93-mods --scope user
claude plugin install cache-meter@patron93-mods --scope user
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `patron93/claude-code-mods`, then **Add plugin**.

The mod API is early access and may change between Claude Code releases; these mods were built on Claude Code 2.1.335.
