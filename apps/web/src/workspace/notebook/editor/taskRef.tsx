import { mergeAttributes, Node } from '@tiptap/core';
import { type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { type JSX, useMemo } from 'react';
import { createTaskActions } from '../../tasks/taskActions';
import { focusTask } from '../../tasks/taskFocus';
import { taskDueLabel } from '../../tasks/taskModel';
import { tasksStoreFor, useTasks } from '../../tasks/tasksStore';
import { Icon } from '../../ui/Icon';
import type { NotebookContext } from './notebookContext';

/** A task shown inside a page. Only its id is stored; removing it here never deletes the task. */
export const taskRefNode = (ctx: NotebookContext): Node =>
  Node.create({
    name: 'taskRef',
    group: 'block',
    atom: true,
    addAttributes: () => ({
      taskId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-task-id'),
        renderHTML: ({ taskId }: { readonly taskId?: unknown }) => ({ 'data-task-id': taskId }),
      },
    }),
    parseHTML: () => [{ tag: 'div[data-task-id]' }],
    renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes)],
    renderText: ({ node }) => ctx.tasks().find((t) => t.id === node.attrs['taskId'])?.title ?? '',
    addNodeView: () =>
      ReactNodeViewRenderer((props: NodeViewProps) => <TaskRefView {...props} scope={ctx.scope} />),
  });

function TaskRefView({
  node,
  editor,
  deleteNode,
  scope,
}: NodeViewProps & { readonly scope: string }): JSX.Element {
  const { status, tasks } = useTasks(scope);
  const actions = useMemo(() => createTaskActions(tasksStoreFor(scope)), [scope]);
  const task = tasks.find((t) => t.id === node.attrs['taskId']);
  const done = task !== undefined && task.doneAt !== null;
  const due = task === undefined || done ? null : taskDueLabel(task, Date.now());
  return (
    <NodeViewWrapper className={done ? 'df-task-ref df-task-ref--done' : 'df-task-ref'}>
      {task === undefined ? (
        <span className="df-task-ref__title">
          {status === 'loading' ? 'Loading task…' : 'This task was deleted'}
        </span>
      ) : (
        <>
          <button
            type="button"
            className="df-task__check"
            aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
            onClick={() => void (done ? actions.reopen(task) : actions.complete(task))}
          >
            <span className="df-task__box" aria-hidden="true">
              {done ? <Icon name="check" size={14} /> : null}
            </span>
          </button>
          <button
            type="button"
            className="df-task-ref__title"
            title="Open in Tasks"
            onClick={() => focusTask(task.id)}
          >
            {task.title}
          </button>
          {due !== null ? (
            <span
              className={due.overdue ? 'df-task-ref__due df-task__due--late' : 'df-task-ref__due'}
            >
              {due.text}
            </span>
          ) : null}
        </>
      )}
      {editor.isEditable ? (
        <button
          type="button"
          className="df-task__check"
          aria-label={`Remove ${task?.title ?? 'deleted task'} from this page`}
          onClick={() => {
            deleteNode();
            editor.view.focus();
          }}
        >
          <Icon name="x" size={16} />
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}
