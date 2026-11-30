# Dip-recovery swing bot (BTC scalp race)

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/f935404067-a11y/btc-dip-recovery-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/f935404067-a11y/btc-dip-recovery-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/f935404067-a11y/btc-dip-recovery-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/f935404067-a11y/btc-dip-recovery-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A trading bot for make.fun's "BTC scalp race on 1-minute bars" bounty ($100 in USDC). It trades Coinbase Wrapped BTC (CBBTC) against USDC, long only, starting from 1,000 USDC of paper money.

## Strategy

- **Core:** buy $800 when the close is at least 80 bps below the highest close of the last 120 one-minute bars (buy the dip). Hold until the position is worth 300 bps over its cost basis, or the close falls 150 bps below the highest close since entry (trailing stop).
- **Satellite:** the race only ranks entries with at least 20 trades, so a $150 slice cycles in and out, at most 12 round trips (24 trades) per run, one action every 8 bars. The slice is tracked exactly from the fills the harness reports, so a sell only ever sells the quantity a buy fill actually delivered, and a rejected fill is retried instead of losing the slice.

One-minute bars move only a few basis points while a full-size round trip costs about 26 bps in fees, slippage and pool impact, so frequent full-size scalping loses; the bot instead holds a swing position through the move and pays the small, capped cost of the satellite churn for the trade count.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

## Layout

- `main.ts` — the entrypoint the grader runs (`node /bot/main.ts`)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay SDK shim

---

<sub>Entered on [make.fun](https://make.fun/?ref=vf6yenpr&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
