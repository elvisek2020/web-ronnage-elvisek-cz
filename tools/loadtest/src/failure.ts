/** A bot step failed; `message` is short and groups well in the summary. */
export class BotFailure extends Error {
  override name = 'BotFailure';
}
