/**
 * M4.7 server chat (docs/milestones/M4.7.md §6.1, ADR 0023, docs/modules/chat.md): a pure service
 * used by the zone room. Chat is not a sim module: it changes no world state.
 */
export {
  type ChatDirectory,
  type ChatOutcome,
  type ChatParticipant,
  type ChatSender,
  ChatService,
  chatRejection,
  muteActive,
  mutedRejection,
} from './chat-service';
export { type BucketSet, ChatRateBuckets, type TakeResult } from './rate-buckets';
export { RepeatGuard } from './repeat-guard';
export { type ContextQuery, ChatRingBuffer, type RecentSender, type RingLine } from './ring-buffer';
