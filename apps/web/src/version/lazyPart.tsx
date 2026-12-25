import {
  type ComponentType,
  type JSX,
  type LazyExoticComponent,
  lazy,
  useEffect,
  useRef,
} from 'react';
import { fillInPlace, versionWatch } from './notice';

/**
 * Lazily loaded components that survive a file that is gone, as after a release that removed it or
 * without a connection. A plain `lazy` would take the whole page down.
 */
const lazyOr =
  (Missing: ComponentType<{ readonly onClose?: () => void }>) =>
  <P extends object>(
    load: () => Promise<ComponentType<P>>,
  ): LazyExoticComponent<ComponentType<P>> =>
    lazy(() =>
      load().then(
        (part) => ({ default: part }),
        (error: unknown) => {
          console.error('A part of DayFlow did not load.', error);
          return { default: Missing as ComponentType<P> };
        },
      ),
    );

/** In place of a dialog or a popover: tells its owner that it is closed, and raises the notice. */
function MissingPart({ onClose }: { readonly onClose?: () => void }): null {
  const close = useRef(onClose);
  useEffect(() => {
    versionWatch.partMissing(true);
    close.current?.();
  }, []);
  return null;
}

function MissingView(): JSX.Element {
  const box = useRef<HTMLElement | null>(null);
  useEffect(() => (box.current ? fillInPlace(box.current) : undefined), []);
  return <section ref={box} className="df-version-part" aria-label="Not loaded" />;
}

/** For what opens over the page. */
export const lazyPart = lazyOr(MissingPart);
/** For what fills a place in the page, which would otherwise be blank. */
export const lazyView = lazyOr(MissingView);
