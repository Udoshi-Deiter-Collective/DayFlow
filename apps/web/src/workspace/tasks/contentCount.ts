const some = (n: number, one: string): readonly string[] =>
  n === 0 ? [] : [`${n} ${one}${n === 1 ? '' : 's'}`];

/** "2 tasks and 1 page"; "nothing" when there are neither. */
export const contentCount = (tasks: number, pages: number): string =>
  [...some(tasks, 'task'), ...some(pages, 'page')].join(' and ') || 'nothing';
