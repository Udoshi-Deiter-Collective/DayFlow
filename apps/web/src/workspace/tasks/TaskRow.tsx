import type { JSX } from 'react';
import { Button, GridListItem } from 'react-aria-components';
import type { TaskRecord } from '../../content-host/task-types';
import { MaskedText } from '../privacy/MaskedText';
import { Icon } from '../ui/Icon';
import { DEFAULT_LIST, taskDueLabel } from './taskModel';

export interface TaskRowProps {
  readonly task: TaskRecord;
  readonly nowMs: number;
  readonly masked: boolean;
  readonly indented: boolean;
  readonly reorderable: boolean;
  readonly onToggle: (task: TaskRecord) => void;
}

const REPEAT_LABEL = {
  daily: 'Every day',
  weekday: 'Every weekday',
  weekly: 'Every week',
  monthly: 'Every month',
} as const;

export function TaskRow({
  task,
  nowMs,
  masked,
  indented,
  reorderable,
  onToggle,
}: TaskRowProps): JSX.Element {
  const done = task.doneAt !== null;
  const due = taskDueLabel(task, nowMs);
  const name = masked ? 'hidden task' : task.title;
  return (
    <GridListItem
      id={task.id}
      textValue={masked ? 'Hidden task' : task.title}
      className={['df-task', indented ? 'df-task--sub' : '', done ? 'df-task--done' : '']
        .filter(Boolean)
        .join(' ')}
    >
      {reorderable ? (
        <Button slot="drag" className="df-task__drag" aria-label={`Reorder ${name}`}>
          <Icon name="ellipsis" size={16} />
        </Button>
      ) : null}
      <Button
        className="df-task__check"
        aria-label={done ? `Reopen ${name}` : `Complete ${name}`}
        onPress={() => onToggle(task)}
      >
        <span className="df-task__box" aria-hidden="true">
          {done ? <Icon name="check" size={14} /> : null}
        </span>
      </Button>
      <span className="df-task__main">
        <span className="df-task__title">
          <MaskedText text={task.title} masked={masked} />
        </span>
        {masked ? null : (
          <span className="df-task__meta">
            {due !== null && !done ? (
              <span className={due.overdue ? 'df-task__due df-task__due--late' : 'df-task__due'}>
                {due.text}
              </span>
            ) : null}
            {task.repeat !== 'none' ? <span>{REPEAT_LABEL[task.repeat]}</span> : null}
            {task.priority !== 'normal' ? (
              <span>{task.priority === 'high' ? 'High priority' : 'Low priority'}</span>
            ) : null}
            {task.list !== DEFAULT_LIST ? <span>{task.list}</span> : null}
            {task.tags.map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
          </span>
        )}
      </span>
    </GridListItem>
  );
}
