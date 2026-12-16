# WashoutDip strategy

Buy a confirmed bounce after a washout, in small tranches, with brakes —
instead of chasing fresh momentum to the top of a move.

## Signal
A curve qualifies when it has washed out 22-55% from its high of the last
~3000 slots (that high came with at least 8 SOL of real reserve), price is
already 4-28% off the washout low, the newest trade is a buy, and the last
10 trades show buyers returning broadly: at least 6 buys from at least 4
distinct buyers, net inflow at least 0.3 SOL, sells at most 40% of flow.
Real reserve at entry must be 5-80 SOL. Candidates in the same batch are
ranked by washout depth, net flow, buyer breadth and reserve depth, damped
by how far the rebound has already run.

## Sizing and brakes
Base stake 0.06 SOL (0.10 SOL on curves holding 20+ SOL), at most 3
tranches, and adds only into a position already up 2-12% — never averaging
down. Every order stays inside the harness cap of 1% of real reserve. A
0.35 SOL drawdown from the equity peak pauses new entries for 1500 slots;
below 9.55 SOL equity new entries stop; five losing exits in a row pause
entries for 800 slots. If round trips fall behind a 28-trip-per-6h pace
(the guardrail needs 20), thresholds loosen and stakes halve rather than
missing the bar.

## Exits
+22% take profit; trailing stop once up 12% (give back at most 10 points);
-10% stop; flow-fade exit when the newest 8 trades net below -1.5 SOL
without a cushion; 500-slot stale exit; 600-slot cooldown per mint, at
most 2 entries per mint.

## Determinism
No clock, no randomness, no I/O. Decisions are a pure function of the
batch stream, so both grader executions produce identical action logs.
