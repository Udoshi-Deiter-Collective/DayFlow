/**
 * The per-Watch Why popover (BOARD-03, D-14): "Why is this here?" from a card's action cluster (or
 * the palette, for the focused Watch), answered with exactly the spread's Why content (`WhyContent`
 * over `describePlacement` and the engine's real decomposition) and the same inputs the spread
 * passes. Nothing is generated: the copy comes only from the fixed phrase maps (T-05-22-02).
 *
 * It is anchored to the Why button that opened it. From the palette there is no button press, so it
 * anchors to that Watch's Why button in an open dialog (the spread), else on the board, else to the
 * Watch's tile, Orbit node or In-orbit row. When the Watch is nowhere on screen it opens the spread
 * instead, which carries the same Why section.
 *
 * While open: ADR-0014 'why-popover' freezes the Orbit and the engine's focus lock holds reflow
 * (both through `whyPopoverStore`). Escape closes only the popover and returns focus to its opener;
 * inside the spread the shared Popover portals into the dialog, so it is reachable there.
 * Privacy Curtain (TUNE-04, 05-25): a curtained Watch's popover is named after "Hidden watch" and
 * its body carries `data-masked`; the Why copy itself never names the Watch or shows its values.
 */

import '../board/spread.css';
import './why.css';
import { type JSX, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { holdStateFor } from '../board/spreadModel';
import { WhyContent } from '../board/WhyContent';
import { bindingFor, isHubSignalId } from '../board/watchBindings';
import { curtainedName, isCurtained } from '../privacy/curtain';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { Popover } from '../ui/Popover';
import { useWhyPopoverTarget, whyPopoverStore } from './whyOverlayStore';

/** The faucet convention the engine reads (05-10/05-12): a closed desk is `desk:<desk>`. */
const FAUCET_PREFIX = 'desk:';

const escapeId = (id: string): string =>
  typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id;

const isShown = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && el.isConnected && el.getClientRects().length > 0;

/** The element the popover hangs from, in the order described above; null when none is shown. */
export function findWhyAnchor(watchId: string, opener: Element | null): HTMLElement | null {
  const id = escapeId(watchId);
  const whyButton = `[data-why-for="${id}"]`;
  if (opener instanceof HTMLElement && opener.matches(whyButton) && isShown(opener)) return opener;
  const dialog = document.querySelector('dialog[open]');
  const candidates = [
    dialog?.querySelector(whyButton) ?? null,
    dialog === null ? document.querySelector(whyButton) : null,
    dialog === null
      ? document.querySelector(`[data-widget-id="${id}"], [data-watch-id="${id}"]`)
      : null,
  ];
  return candidates.find(isShown) ?? null;
}

const findEntry = (
  entries: readonly RankedWatchEntry[],
  shelved: readonly RankedWatchEntry[],
  watchId: string,
): RankedWatchEntry | null =>
  entries.find((e) => e.watch.id === watchId) ??
  shelved.find((e) => e.watch.id === watchId) ??
  null;

function WhyPopoverBody({
  entry,
  onClose,
}: {
  readonly entry: RankedWatchEntry;
  readonly onClose: () => void;
}): JSX.Element {
  const { ranked, coreTuning, state } = useBoard();
  const watchId = entry.watch.id;
  const masked = isCurtained(entry.watch, state.tuning.privacy);
  const hub = isHubSignalId(watchId);
  const desk = hub ? null : bindingFor(watchId).desk;
  const sourceClosed =
    desk !== null &&
    coreTuning.intake.intentionalGate.gatedSourceIds.includes(`${FAUCET_PREFIX}${desk}`);
  return (
    <div
      className="df-why-popover__body"
      data-why-popover-id={watchId}
      data-private={entry.watch.private ? 'true' : undefined}
      data-masked={masked ? 'true' : undefined}
    >
      <WhyContent
        item={entry.rankItem}
        kind={bindingFor(watchId).kind}
        evidence={entry.rankItem.evidence}
        holdState={holdStateFor(ranked, watchId, coreTuning.attention.sensory === 'still')}
        snoozedUntil={entry.watch.snoozedUntil ?? null}
        tuningNote={
          sourceClosed ? 'You closed this source: its new stories are not counted' : undefined
        }
        hub={hub}
        headingLevel={3}
      />
      <div className="df-why-popover__foot">
        <button type="button" className="df-bento-pill-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

export function WhyPopover(): JSX.Element | null {
  const target = useWhyPopoverTarget();
  const dispatch = useDispatch();
  const { entries, shelvedEntries, state } = useBoard();
  const anchorRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [shownFor, setShownFor] = useState<string | null>(null);

  // Resolve the anchor before paint, once per target, so the Popover measures the right element.
  useLayoutEffect(() => {
    if (target === null) {
      setShownFor(null);
      return;
    }
    const active = document.activeElement;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    const anchor = findWhyAnchor(target, openerRef.current);
    if (anchor === null) {
      // Not on screen (another route, a collapsed shelf): the spread carries the same Why.
      whyPopoverStore.close();
      dispatch('widget:open', { targetId: target, source: 'button' });
      return;
    }
    anchorRef.current = anchor;
    setShownFor(target);
  }, [target, dispatch]);

  const close = useCallback((restoreFocus = false): void => {
    const opener = openerRef.current ?? anchorRef.current;
    whyPopoverStore.close();
    // Escape returns focus to the opener; a Tab or an outside press leaves focus where it went,
    // unless it fell to <body> with the panel.
    requestAnimationFrame(() => {
      const lost = document.activeElement === null || document.activeElement === document.body;
      if ((restoreFocus || lost) && opener?.isConnected) opener.focus({ preventScroll: true });
    });
  }, []);

  // Escape belongs to the popover first, wherever focus is (it may still be on the Why button,
  // inside the spread, before the Close button takes focus): caught on the window in the capture
  // phase, it closes only the popover, never the spread's Dialog under it, and is spent for the
  // shortcut layer (defaultPrevented).
  useEffect(() => {
    if (shownFor === null) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [shownFor, close]);

  // The Close button takes focus when the popover opens (it is a small non-modal dialog).
  useEffect(() => {
    if (shownFor === null) return;
    const frame = requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-why-popover-id="${escapeId(shownFor)}"] button`)
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [shownFor]);

  // The Watch left the board while open (or the target changed under it): close calmly.
  const entry = shownFor === null ? null : findEntry(entries, shelvedEntries, shownFor);
  useEffect(() => {
    if (shownFor !== null && entry === null) whyPopoverStore.close();
  }, [shownFor, entry]);

  if (shownFor === null || entry === null || target !== shownFor) return null;

  return (
    <Popover
      open
      onClose={close}
      anchorRef={anchorRef}
      role="dialog"
      ariaLabel={`Why ${curtainedName(entry.watch, state.tuning.privacy)} is here`}
      className="df-why-popover"
    >
      <WhyPopoverBody entry={entry} onClose={() => close(true)} />
    </Popover>
  );
}
