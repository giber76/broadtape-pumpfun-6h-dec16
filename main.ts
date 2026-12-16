// WashoutDip — Pump.fun 6H Paper Sprint (Dec 16). See STRATEGY.md.
// Run by the grader as `node /bot/main.ts`; SDK shim vendored in vendor/.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';
await runBot({ onBatch: createStrategy() });
