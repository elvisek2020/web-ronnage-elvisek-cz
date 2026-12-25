/**
 * M4.20 (docs/modules/client-host.md): something a service tells whoever listens. One that throws is reported, the
 * others and the caller go on.
 */
import { reportLater } from '../util/report-later';

export class Signal<Args extends readonly unknown[]> {
  private readonly listeners = new Set<(...args: Args) => void>();

  /** Nobody listens: what it would tell need not be found out. */
  get idle(): boolean {
    return this.listeners.size === 0;
  }

  /** Returns how to stop. */
  readonly on = (listener: (...args: Args) => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  emit(...args: Args): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(...args);
      } catch (cause) {
        reportLater(new Error(`a listener failed: ${String(cause)}`, { cause }));
      }
    }
  }
}
