/**
 * Test double of `Mailer` (M4.1): records every message synchronously when `send` is called, so a
 * test can assert right after the HTTP response without waiting for background delivery. For tests
 * only (server-auth and server-mail tests share it).
 */
import type { MailDelivery, Mailer, MailMessage } from './types';

export interface RecordingMailer extends Mailer {
  readonly sent: MailMessage[];
  /** Makes the next `send` calls reject with this error (null = succeed again). */
  failWith(error: Error | null): void;
}

export function createRecordingMailer(): RecordingMailer {
  const sent: MailMessage[] = [];
  let failure: Error | null = null;
  return {
    transport: 'smtp',
    sent,
    failWith(error) {
      failure = error;
    },
    send(message): Promise<MailDelivery> {
      if (failure) return Promise.reject(failure);
      sent.push(message);
      return Promise.resolve('smtp');
    },
    verifyConnection: () => Promise.resolve(true),
    close() {},
  };
}
