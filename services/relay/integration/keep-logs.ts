import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { consoleTexts } from './browser-logs.js';
import { compose } from './support.js';

/**
 * Runs for every file. A failure keeps the logs of that moment, because the containers are removed
 * at the end, and some earlier. In Phase 1 a refusal stayed unexplained for lack of them. The
 * people in them exist only for the test.
 */
afterEach(async ({ task }) => {
  if (task.result?.state !== 'fail') return;
  const folder = await mkdtemp(path.join(tmpdir(), 'dayflow-messenger-test-logs-'));
  for (const service of ['synapse', 'relay', 'policy-stub', 'matrix-proxy']) {
    const log = await compose('logs', '--no-color', '--timestamps', service).catch(String);
    await writeFile(path.join(folder, `${service}.log`), log);
  }
  for (const [name, text] of consoleTexts()) {
    await writeFile(path.join(folder, `${name}.log`), text);
  }
  console.error(`Logs of the failed test "${task.name}": ${folder}`);
});
