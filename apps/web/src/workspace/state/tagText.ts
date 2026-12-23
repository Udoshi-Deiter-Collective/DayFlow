import { TASK_LIMITS } from '../../content-host/task-guards';

/** Tags typed as "a, #b", or a message saying why they cannot be saved. */
export const parseTags = (text: string): readonly string[] | string => {
  const tags = [
    ...new Set(
      text
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter((t) => t !== ''),
    ),
  ];
  if (tags.length > TASK_LIMITS.tags) return `Use at most ${TASK_LIMITS.tags} tags`;
  if (tags.some((t) => t.length > TASK_LIMITS.tag)) {
    return `Keep each tag under ${TASK_LIMITS.tag + 1} characters`;
  }
  return tags;
};
