[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/AndryXSad/pumpfun-6h-paper-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/AndryXSad/pumpfun-6h-paper-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

# Pump.fun 6H Paper Sprint — Whale-Filter Bot

Entry for the [Pump.fun 6H Paper Sprint: Free Entry, Top 10 Paid](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) bounty on make.fun.

`main.ts` is a deterministic paper-trading bot on the `pumpfun-replay` template
(`pumpfun-forward-6h`, ranked by `net_pnl`). It trades 10 SOL of paper money on
a live 6-hour Pump.fun replay. Paper money only; no real funds traded.

## How it works

- Watch every coin from its `CreateEvent`. Track the largest single buy (in SOL)
  any wallet has made on it so far.
- Buy a coin only once a single wallet has bought at least **6 SOL** of it in one
  trade — a whale-sized buy is the entry signal. One buy per coin, **0.05 SOL**
  per coin, capped at 1% of the real SOL reserve.
- Entry also needs real SOL reserves of at least 1 SOL at decision time.
- Exit the whole position when its sell value reaches **1.60x** its cost, when it
  falls to **0.99x** its cost, or after **3600 slots** held. No trailing stop,
  no partial exits, no re-entry.
- At most 5 open positions, at most 16 orders per reply.

## Local results

Backtested on the kit's dev window with a faithful Python replay of
`agent-fun/replay/v2` (validated against `grade-local`):

- Full dev window: **+0.045 SOL** net PnL, 109 coins, max drawdown 1%.
- Split-window robustness: first half **+0.030 SOL** (38 coins), second half
  **+0.005 SOL** (72 coins) — positive in both halves.
- Guardrails: 109 distinct mints with round trips >= 0.01 SOL (>= 20 required),
  max drawdown 1% (<= 50% required).
