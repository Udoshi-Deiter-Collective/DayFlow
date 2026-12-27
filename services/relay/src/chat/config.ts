/** Settings of chat. Chat is always on; calls and alerts need their own settings. */

import { createPrivateKey, type KeyObject } from 'node:crypto';
import { resolve } from 'node:path';
import type { CallSettings } from './livekit.js';

export interface ChatConfig {
  /** What carries words and reactions. Everything else in chat is the relay's either way. */
  readonly transport: 'relay' | 'matrix';
  /** New chats are encrypted from end to end. */
  readonly encryption: boolean;
  /** Where sent files are kept. */
  readonly filesDir: string;
  /** Null: there are no calls. */
  readonly calls: CallSettings | null;
  /** Null: no alerts while DayFlow is closed. */
  readonly push: { readonly vapidKey: KeyObject; readonly subject: string } | null;
}

type Env = Readonly<Record<string, string | undefined>>;

export function parseChatConfig(env: Env): {
  readonly config: ChatConfig;
  readonly issues: readonly string[];
  readonly secrets: readonly string[];
} {
  const issues: string[] = [];
  const secrets: string[] = [];
  const read = (name: string): string => env[name]?.trim() ?? '';

  let calls: CallSettings | null = null;
  if (read('DAYFLOW_CALLS_ENABLED') === '1') {
    const publicUrl = read('DAYFLOW_LIVEKIT_URL').replace(/\/$/, '');
    const internalUrl = read('DAYFLOW_LIVEKIT_INTERNAL_URL').replace(/\/$/, '');
    const apiKey = read('DAYFLOW_LIVEKIT_API_KEY');
    const apiSecret = read('DAYFLOW_LIVEKIT_API_SECRET');
    if (!/^wss?:\/\/[^/?#@]+$/.test(publicUrl)) {
      issues.push('DAYFLOW_LIVEKIT_URL must be a ws or wss origin');
    }
    if (!/^https?:\/\/[^/?#@]+$/.test(internalUrl)) {
      issues.push('DAYFLOW_LIVEKIT_INTERNAL_URL must be an http or https origin');
    }
    if (apiKey.length < 8) issues.push('DAYFLOW_LIVEKIT_API_KEY is required for calls');
    if (apiSecret.length < 32) {
      issues.push('DAYFLOW_LIVEKIT_API_SECRET must be at least 32 characters');
    }
    secrets.push(apiSecret);
    calls = { publicUrl, internalUrl, apiKey, apiSecret };
  }

  let push: ChatConfig['push'] = null;
  const raw = read('DAYFLOW_WEBPUSH_PRIVATE_KEY');
  const subject = read('DAYFLOW_WEBPUSH_SUBJECT');
  if (raw && subject) {
    try {
      const vapidKey = createPrivateKey(
        raw.startsWith('-----') ? raw : Buffer.from(raw, 'base64').toString('utf8'),
      );
      if (vapidKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error();
      push = { vapidKey, subject };
    } catch {
      // The cause can quote the value.
      issues.push('DAYFLOW_WEBPUSH_PRIVATE_KEY must be a P-256 private key');
    }
    secrets.push(raw);
  }

  const transport = read('DAYFLOW_CHAT_TRANSPORT') || 'relay';
  if (transport !== 'relay' && transport !== 'matrix') {
    issues.push('DAYFLOW_CHAT_TRANSPORT must be relay or matrix');
  }

  const encryption = read('DAYFLOW_CHAT_ENCRYPTION') === '1';
  if (encryption && transport !== 'matrix') {
    issues.push('DAYFLOW_CHAT_ENCRYPTION needs DAYFLOW_CHAT_TRANSPORT=matrix');
  }

  const filesDir = resolve(read('DAYFLOW_CHAT_FILES_DIR') || 'data/chat-files');
  return {
    config: {
      transport: transport === 'matrix' ? 'matrix' : 'relay',
      encryption,
      filesDir,
      calls,
      push,
    },
    issues,
    secrets: secrets.filter(Boolean),
  };
}
