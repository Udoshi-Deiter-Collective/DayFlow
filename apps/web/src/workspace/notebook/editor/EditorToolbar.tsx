import type { ChainedCommands, Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { type FormEvent, type JSX, type ReactNode, useState } from 'react';
import { Button, ToggleButton, Toolbar } from 'react-aria-components';
import { Icon } from '../../ui/Icon';
import { chooseFiles } from './attachFiles';
import { toLinkUrl } from './links';
import type { NotebookContext } from './notebookContext';

interface Toggle {
  readonly label: string;
  readonly face: ReactNode;
  readonly isActive: (editor: Editor) => boolean;
  readonly run: (chain: ChainedCommands) => ChainedCommands;
}

const heading = (level: 1 | 2 | 3): Toggle => ({
  label: `Heading ${level}`,
  face: `H${level}`,
  isActive: (e) => e.isActive('heading', { level }),
  run: (c) => c.toggleHeading({ level }),
});

const TOGGLES: readonly Toggle[] = [
  heading(1),
  heading(2),
  heading(3),
  {
    label: 'Bold',
    face: <strong>B</strong>,
    isActive: (e) => e.isActive('bold'),
    run: (c) => c.toggleBold(),
  },
  {
    label: 'Italic',
    face: <em>I</em>,
    isActive: (e) => e.isActive('italic'),
    run: (c) => c.toggleItalic(),
  },
  {
    label: 'Strikethrough',
    face: <s>S</s>,
    isActive: (e) => e.isActive('strike'),
    run: (c) => c.toggleStrike(),
  },
  {
    label: 'Bullet list',
    face: 'Bullets',
    isActive: (e) => e.isActive('bulletList'),
    run: (c) => c.toggleBulletList(),
  },
  {
    label: 'Numbered list',
    face: 'Numbers',
    isActive: (e) => e.isActive('orderedList'),
    run: (c) => c.toggleOrderedList(),
  },
  {
    label: 'Checklist',
    face: <Icon name="circle-check" size={16} />,
    isActive: (e) => e.isActive('taskList'),
    run: (c) => c.toggleTaskList(),
  },
  {
    label: 'Quote',
    face: 'Quote',
    isActive: (e) => e.isActive('blockquote'),
    run: (c) => c.toggleBlockquote(),
  },
  {
    label: 'Code block',
    face: <Icon name="code" size={16} />,
    isActive: (e) => e.isActive('codeBlock'),
    run: (c) => c.toggleCodeBlock(),
  },
];

const TABLE_ACTIONS: readonly {
  readonly label: string;
  readonly run: (chain: ChainedCommands) => ChainedCommands;
}[] = [
  { label: 'Add row', run: (c) => c.addRowAfter() },
  { label: 'Add column', run: (c) => c.addColumnAfter() },
  { label: 'Delete row', run: (c) => c.deleteRow() },
  { label: 'Delete column', run: (c) => c.deleteColumn() },
  { label: 'Delete table', run: (c) => c.deleteTable() },
];

export interface EditorToolbarProps {
  readonly editor: Editor;
  readonly ctx: NotebookContext;
}

export function EditorToolbar({ editor, ctx }: EditorToolbarProps): JSX.Element {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      active: TOGGLES.map((t) => t.isActive(e)),
      inTable: e.isActive('table'),
      href: e.isActive('link') ? String(e.getAttributes('link')['href'] ?? '') : null,
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const [linking, setLinking] = useState(false);
  const run = (command: Toggle['run']): void => {
    // Tiptap's own focus() waits a frame, and a key pressed in that frame would reach the
    // workspace's single-key shortcuts instead of the page.
    editor.view.focus();
    command(editor.chain()).run();
  };

  return (
    <div className="df-notebook__tools">
      <Toolbar aria-label="Formatting" className="df-notebook__toolbar">
        {TOGGLES.map((t, i) => (
          <ToggleButton
            key={t.label}
            aria-label={t.label}
            className="df-notebook__tool"
            isSelected={state.active[i] ?? false}
            onChange={() => run(t.run)}
          >
            {t.face}
          </ToggleButton>
        ))}
        <ToggleButton
          aria-label="Link"
          className="df-notebook__tool"
          isSelected={state.href !== null || linking}
          onChange={() => setLinking(!linking)}
        >
          <Icon name="link-2" size={16} />
        </ToggleButton>
        <Button
          className="df-notebook__tool"
          isDisabled={state.inTable}
          onPress={() => run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))}
        >
          Table
        </Button>
        <Button
          aria-label="Add image or file"
          className="df-notebook__tool"
          onPress={() => chooseFiles(editor, ctx)}
        >
          <Icon name="paperclip" size={16} />
        </Button>
        <Button
          className="df-notebook__tool"
          isDisabled={!state.canUndo}
          onPress={() => run((c) => c.undo())}
        >
          Undo
        </Button>
        <Button
          className="df-notebook__tool"
          isDisabled={!state.canRedo}
          onPress={() => run((c) => c.redo())}
        >
          Redo
        </Button>
      </Toolbar>
      {state.inTable ? (
        <>
          <Toolbar aria-label="Table" className="df-notebook__toolbar">
            {TABLE_ACTIONS.map((a) => (
              <Button key={a.label} className="df-notebook__tool" onPress={() => run(a.run)}>
                {a.label}
              </Button>
            ))}
          </Toolbar>
          <p className="df-tasks__hint">
            Tab moves between cells. Use the arrow keys to leave the table.
          </p>
        </>
      ) : null}
      {linking ? (
        <LinkForm editor={editor} href={state.href} onClose={() => setLinking(false)} />
      ) : null}
    </div>
  );
}

interface LinkFormProps {
  readonly editor: Editor;
  readonly href: string | null;
  readonly onClose: () => void;
}

function LinkForm({ editor, href, onClose }: LinkFormProps): JSX.Element {
  const [text, setText] = useState(href ?? '');
  const [invalid, setInvalid] = useState(false);
  const close = (): void => {
    onClose();
    editor.view.focus();
  };
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const url = toLinkUrl(text);
    if (url === null) {
      setInvalid(true);
      return;
    }
    editor.view.focus();
    const chain = editor.chain().extendMarkRange('link');
    // With nothing selected there is no text to link, so the address itself becomes the text.
    if (editor.state.selection.empty && href === null) {
      chain
        .insertContent({
          type: 'text',
          text: text.trim(),
          marks: [{ type: 'link', attrs: { href: url } }],
        })
        .run();
    } else chain.setLink({ href: url }).run();
    onClose();
  };
  const openable = href === null ? null : toLinkUrl(href);
  return (
    <form
      className="df-notebook__link"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <input
        className="df-tasks__input"
        aria-label="Link address"
        aria-invalid={invalid}
        {...(invalid ? { 'aria-describedby': 'df-notebook-link-error' } : {})}
        placeholder="example.org"
        // biome-ignore lint/a11y/noAutofocus: the user just pressed Link to type here
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
      />
      <button type="submit" className="df-bento-cta">
        Save link
      </button>
      {href !== null ? (
        <button
          type="button"
          className="df-bento-pill-btn"
          onClick={() => {
            editor.view.focus();
            editor.chain().extendMarkRange('link').unsetLink().run();
            onClose();
          }}
        >
          Remove link
        </button>
      ) : null}
      {openable !== null ? (
        <a className="df-bento-pill-btn" href={openable} target="_blank" rel="noopener noreferrer">
          Open link
        </a>
      ) : null}
      {invalid ? (
        <p id="df-notebook-link-error" className="df-tasks__error" role="alert">
          Enter a web or email address.
        </p>
      ) : null}
    </form>
  );
}
