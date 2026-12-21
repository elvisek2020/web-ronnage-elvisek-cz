/**
 * The page's error ring buffer (P1). Imported first by `main.ts`: ES modules evaluate in import
 * order, so the capture is installed before any other module of the client runs (errors thrown
 * while the renderer or the audio modules initialise are caught too).
 */
import { createErrorBuffer, installErrorCapture } from './error-buffer';

export const clientErrors = createErrorBuffer();

if (typeof window !== 'undefined') installErrorCapture(clientErrors, window, console);
