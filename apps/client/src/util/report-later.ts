/**
 * The error of a part (a feature, a listener, a layer) goes the way of every uncaught one: to the console and the bug
 * report (`diagnostics/capture.ts`), and in a test it is a failure. It must not stop what called the part.
 */
export function reportLater(error: Error): void {
  setTimeout(() => {
    throw error;
  });
}
