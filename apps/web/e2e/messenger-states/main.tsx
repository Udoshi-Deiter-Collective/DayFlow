import '../../../../packages/tokens/generated/themes.css';
import { type JSX, type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Dialog } from '../../src/workspace/ui/Dialog';
import { Field } from '../../src/workspace/ui/Field';
import { Icon } from '../../src/workspace/ui/Icon';
import '../../src/workspace/workspace.css';
import { SCREENS } from './screens';

/**
 * Opened as `/?state=<name>&theme=dark`. Each screen of the messenger adds its states here, under the
 * ID that UI-SPEC gives it.
 */

function Typing({
  error = null,
  multiline,
}: {
  readonly error?: string | null;
  readonly multiline?: number;
}): JSX.Element {
  const [value, setValue] = useState('');
  return (
    <Field
      label="Recovery key"
      hint="12 groups of 4 characters."
      error={error}
      {...(multiline === undefined ? {} : { multiline })}
      autoComplete="off"
      value={value}
      onChange={setValue}
    />
  );
}

function Frame({
  closeOnBackdrop,
  children,
}: {
  readonly closeOnBackdrop?: boolean;
  readonly children: ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(true);
  return (
    <main>
      <h1>Messenger states</h1>
      <p>{open ? 'Open' : 'Closed'}</p>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="DayFlow Messenger"
        {...(closeOnBackdrop === undefined ? {} : { closeOnBackdrop })}
      >
        {children}
      </Dialog>
    </main>
  );
}

type States = Readonly<Record<string, () => JSX.Element>>;
/** Every file in `states` adds its own, so that nobody has to change this one. */
const FILES = import.meta.glob<{ readonly STATES: States }>('./states/*.tsx', { eager: true });

const STATES: States = {
  ...SCREENS,
  ...Object.assign({}, ...Object.values(FILES).map((file) => file.STATES)),
  field: () => (
    <Frame>
      <Typing />
    </Frame>
  ),
  'field-error': () => (
    <Frame closeOnBackdrop={false}>
      <p>
        <Icon name="triangle-alert" size={16} />{' '}
        <span className="df-visually-hidden">Warning:</span> Keep this key.
      </p>
      <Typing multiline={2} error="There is a typing error in this key." />
    </Frame>
  ),
};

/** For the test that no screen is left out. */
(globalThis as { messengerStates?: readonly string[] }).messengerStates = Object.keys(STATES);

const query = new URLSearchParams(location.search);
const name = query.get('state') ?? '';
document.documentElement.setAttribute(
  'data-df-theme',
  query.get('theme') === 'dark' ? 'lumen-dark' : 'lumen-light',
);
const root = document.getElementById('root');
if (root === null) throw new Error('No #root');
const State = STATES[name];
createRoot(root).render(State ? <State /> : <p>Unknown state: {name}</p>);
