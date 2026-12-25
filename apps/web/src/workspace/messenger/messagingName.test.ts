import { expect, it } from 'vitest';
/** The relay's own test reads the same file. */
import examples from '../../../../../services/relay/src/messenger/messaging-names.json?raw';
import { problemWithName } from './messagingName';

const EXAMPLES = JSON.parse(examples) as {
  readonly allowed: readonly string[];
  readonly refused: Readonly<Record<string, readonly string[]>>;
};

it('allows and refuses the names that the relay does, and says why', () => {
  for (const name of EXAMPLES.allowed) expect(problemWithName(name), name).toBeNull();
  for (const [problem, names] of Object.entries(EXAMPLES.refused)) {
    for (const name of names) expect(problemWithName(name), JSON.stringify(name)).toBe(problem);
  }
});
