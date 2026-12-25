/** On narrow screens the panel with the chosen interest is below the board, so bring it into view. */
export const showInPanel = (): void => {
  if (!matchMedia('(max-width: 1120px)').matches) return;
  document.querySelector('.df-inspector-card')?.scrollIntoView({ block: 'nearest' });
};
