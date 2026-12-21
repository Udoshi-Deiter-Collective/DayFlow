import { bindingFor } from '../board/watchBindings';

/** One faucet per desk: the desk Watches on the board, first name wins for a shared desk. */
export interface DeskFaucet {
  readonly watchId: string;
  readonly name: string;
  readonly desk: string;
}

export const deskFaucets = (
  watches: readonly { readonly id: string; readonly name: string }[],
): readonly DeskFaucet[] => {
  const seen = new Set<string>();
  const out: DeskFaucet[] = [];
  for (const w of watches) {
    const desk = bindingFor(w.id).desk;
    if (desk === null || seen.has(desk)) continue;
    seen.add(desk);
    out.push({ watchId: w.id, name: w.name, desk });
  }
  return out;
};
