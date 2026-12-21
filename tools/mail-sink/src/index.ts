export {
  DEFAULT_MAIL_SINK_URL,
  extractPasswordResetToken,
  extractVerificationToken,
  fetchMessages,
  waitForMessage,
  type FetchLike,
  type WaitForMessageOptions,
} from './client';
export {
  mailSinkOptionsFromEnv,
  parseMail,
  startMailSink,
  type MailSink,
  type MailSinkOptions,
  type ParsedMail,
  type SinkMessage,
} from './sink';
