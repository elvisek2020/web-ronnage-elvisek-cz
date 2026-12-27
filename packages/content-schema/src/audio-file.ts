/** Paths of the sounds the client plays (content/audio.yaml, content/voices.yaml). */
import { z } from 'zod';

/** Audio containers the manifest accepts (the browser decides what it can decode). */
export const AUDIO_FILE_EXTENSIONS = ['ogg', 'opus', 'mp3', 'm4a', 'wav', 'webm'] as const;

/**
 * Path relative to `apps/client/public/audio/` (served at `<BASE_URL>audio/<path>`): lower-case
 * snake/kebab segments separated by `/`, no `..`, no leading slash, one of the known extensions.
 */
export const AudioFilePath = z
  .string()
  .regex(
    new RegExp(
      `^(?:[a-z0-9]+(?:[_-][a-z0-9]+)*/)*[a-z0-9]+(?:[_-][a-z0-9]+)*\\.(?:${AUDIO_FILE_EXTENSIONS.join('|')})$`,
    ),
    'must be a relative path like "music/title.m4a" (lower-case, no "..")',
  );
