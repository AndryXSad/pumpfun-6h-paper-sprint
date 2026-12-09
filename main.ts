// Pump.fun 6H Paper Sprint entry: whale-filter bot (see strategy.ts for the design).
// Run by the grader as `node /bot/main.ts`; the protocol lives in the vendored SDK
// shim (vendor/agentfun-bot.ts, a byte-identical copy of the kit's sdk/ts file).

import { runBot } from './vendor/agentfun-bot.ts';
import { createStrategy } from './strategy.ts';

const strategy = createStrategy();

await runBot({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});
