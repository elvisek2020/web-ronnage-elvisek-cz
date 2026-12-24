/**
 * `BotConfig.login` of the load tool (docs/milestones/M2.md §8.2, M4.1.md): an ordinary account through the
 * public API – register or log in, confirm the e-mail through the dev mail sink, find or create the
 * character. Never used by the service of the server (`apps/bots`, M4.19), whose bots have no password.
 */
import type { BotApi } from './api';
import { verifyBotEmail } from './verify';

export interface BotAccount {
  email: string;
  password: string;
  characterName: string;
  classId: string;
  /** M4.3: appearance of a newly created character (random valid choice from `/api/meta`). */
  appearance?: Readonly<Record<string, string>>;
  api: BotApi;
  /**
   * M4.1: mail sink to confirm an unverified account through; set only when the server requires
   * e-mail verification (meta.emailVerification.required).
   */
  mailSinkUrl: string | undefined;
}

export function accountLogin(
  account: BotAccount,
): () => Promise<{ accessToken: string; characterId: string }> {
  const { api, email, mailSinkUrl } = account;
  return async () => {
    const { accessToken, emailVerified } = await api.session(email, account.password);
    if (!emailVerified && mailSinkUrl !== undefined) {
      await verifyBotEmail(email, accessToken, { api, sinkUrl: mailSinkUrl });
    }
    const { characterName, classId, appearance } = account;
    const character = await api.character(accessToken, characterName, classId, appearance);
    return { accessToken, characterId: character.id };
  };
}
