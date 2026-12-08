import type { AppLocale } from '../../common/i18n/locale';

export const MAIL_QUEUE = 'mail';

export type MailJobName = 'password-reset';

export interface PasswordResetJobData {
  to: string;
  resetUrl: string;
  /** Idioma do email. Opcional: jobs antigos na fila não trazem (saem em português). */
  locale?: AppLocale;
}

export type MailJobData = PasswordResetJobData;
