import { Component, type ReactNode } from 'react';

export interface MessengerBoundaryProps {
  /** What stands in for the messenger after a fault. `retry` draws it again. */
  readonly fallback: (retry: () => void) => ReactNode;
  readonly children: ReactNode;
}

/** A fault in the messenger must never take DayFlow down with it. */
export class MessengerBoundary extends Component<
  MessengerBoundaryProps,
  { readonly hasFailed: boolean }
> {
  override state = { hasFailed: false };

  static getDerivedStateFromError(): { readonly hasFailed: boolean } {
    return { hasFailed: true };
  }

  override render(): ReactNode {
    const { fallback, children } = this.props;
    return this.state.hasFailed ? fallback(() => this.setState({ hasFailed: false })) : children;
  }
}
