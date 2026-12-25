import { useEffect, useRef, useState } from 'react';
import { type FileProblem, problemOf } from './fileText';

export type OpenFile = (onProgress: (percent: number) => void, stop: AbortSignal) => Promise<Blob>;

const SAVED_TYPE = 'application/octet-stream';
/** Long enough for the browser to have started saving. */
const RELEASE_AFTER_MS = 60_000;

/** Hands a file to the browser's own download, never to a page. */
function save(blob: Blob, name: string): void {
  // Whatever it is: with this type no browser opens it in place of saving it.
  const url = URL.createObjectURL(new Blob([blob], { type: SAVED_TYPE }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_AFTER_MS);
}

/**
 * One file of the chat: nothing is asked for before a press, and what was opened is released when
 * the chat is closed.
 */
export function useOpenedFile(open: OpenFile, name: string) {
  const [percent, setPercent] = useState<number | null>(null);
  const [problem, setProblem] = useState<FileProblem | null>(null);
  /** Shown in the page: a `blob:` address and the type that the content has. */
  const [shown, setShown] = useState<{ readonly url: string; readonly type: string } | null>(null);
  /** Opened, but not what it was sent as. */
  const [isOther, setIsOther] = useState(false);
  const blob = useRef<Blob | null>(null);
  const stopper = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);

  useEffect(
    () => () => {
      stopper.current?.abort();
      if (url.current !== null) URL.revokeObjectURL(url.current);
    },
    [],
  );

  const get = async (): Promise<Blob | null> => {
    if (blob.current !== null) return blob.current;
    if (stopper.current !== null) return null;
    const stop = new AbortController();
    stopper.current = stop;
    setProblem(null);
    setPercent(0);
    try {
      blob.current = await open(setPercent, stop.signal);
      return blob.current;
    } catch (error) {
      if (!stop.signal.aborted) setProblem(problemOf(error));
      return null;
    } finally {
      stopper.current = null;
      setPercent(null);
    }
  };

  return {
    ...{ percent, problem, shown, isOther },
    stop: (): void => stopper.current?.abort(),
    /** As a picture or as sound, if the content is one. Otherwise it can only be saved. */
    show: async (kind: 'image' | 'audio'): Promise<void> => {
      const opened = await get();
      if (opened === null) return;
      if (!opened.type.startsWith(`${kind}/`)) return setIsOther(true);
      url.current ??= URL.createObjectURL(opened);
      setShown({ url: url.current, type: opened.type });
    },
    download: async (): Promise<void> => {
      const opened = await get();
      if (opened !== null) save(opened, name);
    },
  };
}
