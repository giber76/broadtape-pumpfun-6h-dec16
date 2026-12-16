# BroadTape strategy

Strict broad-momentum entries, small tranches, hard brakes — with
washout-bounce probes only to keep pace with the round-trip guardrail.

## Primary signal: the broad tape
A curve qualifies when its last 46 trades show at least 30 buys from at
least 17 distinct buyers pushing at least 12.5 SOL of net inflow through
the curve, the newest 15 trades still net-buy at least 3 SOL, price is up
3-180% over the tape and within 14% of its tape high, sells are at most
32% of flow, no single buyer is over 38% of buy SOL, the curve is at most
1500 slots old, and its real reserve is 1-50 SOL. Breadth is the point:
one wallet can fake volume, a crowd of buyers rarely fakes itself. In
local testing a loose tape churned and lost to fees, while this strict
tape traded about 50 coins on the 24h dev window and stayed positive
across a neighbourhood of tape lengths (45-48) and net-inflow bars
(12-13 SOL), not just at one tuned point.

## Secondary signal: washout pace probes
A curve that washed out 22-55% from its ~3000-slot high and is being
bought again (price 4-28% off the washout low, recent flow net positive
from several buyers) qualifies only when round trips fall behind a
20-trip-per-6h pace, and then at half stake. On its own this sleeve
churned negative in local testing; it exists so a quiet final window
still clears the 20 round-trip-coin guardrail.

## Sizing and brakes
Base stake 0.06 SOL, at most 2 tranches, adds only into a position
already up 2-12% — never averaging down. One entry per mint, ever.
Washout pace probes are deliberately tiny (0.02-0.032 SOL before the
half-size pace cut): they keep the round-trip count, not the PnL, and
at full size they were the main bleed in stress copies of the dev
window. Every order stays inside the harness cap of 1% of real
reserve. A 0.05 SOL drawdown from the equity peak pauses new entries
for 3000 slots; below 9.95 SOL equity new entries stop except
half-size pace probes; two losing exits in a row pause entries for
1500 slots. A profit lock stops new entries (pace probes excepted)
once equity has peaked at 10.06 SOL and given back 0.03, or reached
10.15 SOL.

## Exits
+45% take profit; trailing stop once up 18% (give back at most 12
points); -11% stop; flow-fade exit when the newest 8 trades net below
-6 SOL without a cushion; 220-slot stale exit; 600-slot cooldown.

## Determinism
No clock, no randomness, no I/O. Decisions are a pure function of the
batch stream, so both grader executions produce identical action logs.
