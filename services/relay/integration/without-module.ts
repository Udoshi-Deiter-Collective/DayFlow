import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { compose, restartProxy, synapseHealthy } from './support.js';

const CONTAINER = 'dayflow-messenger-test-open-synapse';

/** The entrypoint as shipped, except that the configuration names no module. */
const START = `
import sys
sys.path.insert(0, "/opt/dayflow-src")
import entrypoint
render = entrypoint.render_homeserver
entrypoint.render_homeserver = lambda settings: {**render(settings), "modules": []}
entrypoint.main()
`;

/**
 * Runs `work` on the same data while Synapse has no policy, to make what our rules forbid. Then the
 * real Synapse takes over again, also after a failure.
 */
export async function withoutModule<T>(work: () => Promise<T>): Promise<T> {
  // Never both at once: they share one database.
  await compose('stop', 'synapse');
  try {
    await compose(
      ...['run', '-d', '--no-deps', '--service-ports', '--use-aliases', '--name', CONTAINER],
      ...['--entrypoint', 'python', 'synapse', '-c', START],
    );
    await synapseHealthy();
    return await work();
  } finally {
    // `stop` first, so that Synapse finishes what it writes.
    await promisify(execFile)('docker', ['stop', CONTAINER]).catch(() => undefined);
    await promisify(execFile)('docker', ['rm', '-f', CONTAINER]);
    await compose('start', 'synapse');
    await synapseHealthy();
    await restartProxy();
  }
}
