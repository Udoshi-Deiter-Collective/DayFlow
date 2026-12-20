/// <reference lib="webworker" />
/**
 * The engine worker (05-RESEARCH Pattern 2 / D-27): runs the pure engine core off the main thread
 * so the tick never competes with input or paint.
 *
 * Protocol: `EngineRequest` in, `EngineResponse` out, every reply carrying the request id. The
 * discriminated `type` switch is exhaustive; an unknown type or any request before `init` gets an
 * error reply, and a throw inside the core becomes `{ id, error }` — the worker never throws
 * unhandled (T-05-10-02). Clock and seed arrive in the messages; this file reads neither.
 */

import { createEngineCore, type EngineCore } from './engine-core.js';
import type { EngineRequest, EngineResponse } from './protocol.js';

let core: EngineCore | null = null;

const handle = (msg: EngineRequest): EngineResponse => {
  if (msg.type === 'init') {
    core = createEngineCore(msg.seed, msg.profile);
    return { id: msg.id, ok: true };
  }
  if (core === null) {
    return { id: msg.id, error: 'engine not initialised' };
  }
  switch (msg.type) {
    case 'tick':
      return { id: msg.id, snapshot: core.tick(msg.req) };
    case 'intent':
      core.submitIntent(msg.widgetIds);
      return { id: msg.id, ok: true };
    case 'profile':
      core.setProfile(msg.profile);
      return { id: msg.id, ok: true };
    case 'recipes':
      core.setRecipes(msg.recipes);
      return { id: msg.id, ok: true };
    case 'restore':
      core.restore(msg.boardKey, msg.order, msg.tiers);
      return { id: msg.id, ok: true };
    default: {
      const unknown: { readonly id?: unknown; readonly type?: unknown } = msg;
      return {
        id: typeof unknown.id === 'number' ? unknown.id : -1,
        error: `unknown engine request: ${String(unknown.type)}`,
      };
    }
  }
};

self.onmessage = (event: MessageEvent<EngineRequest>): void => {
  const msg = event.data;
  let res: EngineResponse;
  try {
    res = handle(msg);
  } catch (err) {
    res = { id: msg.id, error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(res);
};
