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

Graded with the kit CLI (`grade-local --driver process`, commit `ec18996`):

- Full dev window: **-0.022 SOL** net PnL, 107 coins, 214 fills, win rate 15.9%,
  max drawdown 0.8%. Below holding cash, so **not prize-eligible** on the dev
  window — this entry is on hold and was not submitted.
- Guardrails: 107 distinct mints with round trips >= 0.01 SOL (>= 20 required),
  max drawdown 0.8% (<= 50% required).

Note: an earlier Python backtest reported +0.045 SOL for this configuration, but
it used the wrong tx-failure seed (seed 0 instead of the dev seed
12591856907480962090). Re-running the same configuration through the kit's own
simulator with the correct seed reproduces `grade-local` exactly (-0.022 SOL,
214 fills, 107 coins, 7 failed tx), and the split-window check under the correct
seed is 0.000 / -0.022 SOL — the edge does not survive the second half of the
window. A 59-configuration sweep under the exact model found no configuration
that is both net-positive and positive in both halves (best: +0.022 SOL, second
half -0.033 SOL), so the strategy was not submitted.
