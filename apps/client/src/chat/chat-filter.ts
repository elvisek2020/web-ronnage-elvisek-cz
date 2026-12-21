/**
 * M4.7 (docs/milestones/M4.7.md §5.3): the chat filter baked into the build from the content
 * bundle (`__CHAT_FILTER__` = only `leet`, `profanity` and `allow` of `bundle.moderation.filter`,
 * or null; vite.config.ts). The refused words (`blocked`) and link rules never reach the client.
 * The client
 * uses it only for the optional profanity masking (`maskProfanity` of @ronnage/shared, on top of
 * the server filter, which is the one that decides). The only reader of the Vite define.
 *
 * Tests never call `bakedChatFilter()` (the define does not exist under Vitest): pass a filter
 * explicitly (`TEST_CHAT_FILTER` below or an own fixture).
 */
import { type ChatMaskFilter, maskProfanity } from '@ronnage/shared';

/** The baked filter, null when the bundle has no `moderation` part or outside a Vite build. */
export function bakedChatFilter(): ChatMaskFilter | null {
  return typeof __CHAT_FILTER__ === 'undefined' ? null : __CHAT_FILTER__;
}

/**
 * Minutes of the GM quick mute in the name context menu (`__GM_CONTEXT_MUTE_MINUTES__` =
 * `bundle.moderation.gm.context_mute_minutes`), null without the part or outside a Vite build.
 */
export function bakedContextMuteMinutes(): number | null {
  return typeof __GM_CONTEXT_MUTE_MINUTES__ === 'undefined' ? null : __GM_CONTEXT_MUTE_MINUTES__;
}

/** The text as shown: masked when the setting is on and a filter exists, else unchanged. */
export function displayChatText(
  text: string,
  filter: ChatMaskFilter | null,
  mask: boolean,
): string {
  return mask && filter ? maskProfanity(text, filter) : text;
}

/** Tiny filter for client unit tests (own words, not the content lists). */
export const TEST_CHAT_FILTER: ChatMaskFilter = {
  leet: { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '@': 'a', $: 's' },
  profanity: ['bubak*'],
  allow: ['bubakov'],
};
