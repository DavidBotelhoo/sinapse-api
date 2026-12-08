import type { AppLocale } from '../../../common/i18n/locale';
import type { PasswordResetJobData } from '../mail.types';

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]!);
}

const COPY: Record<AppLocale, {
  subject: string;
  hello: string;
  asked: string;
  ifYouText: string;
  ifYouHtml: string;
  button: string;
  copyLink: string;
  notYou: string;
  signature: string;
}> = {
  'pt-BR': {
    subject: 'Redefinição de senha — Sinapse',
    hello: 'Olá.',
    asked: 'Recebemos um pedido para redefinir sua senha no Sinapse.',
    ifYouText: 'Se foi você, abra o link abaixo para escolher uma nova senha. O link vale por 1 hora.',
    ifYouHtml: 'Se foi você, clique no botão abaixo para escolher uma nova senha. O link vale por 1 hora.',
    button: 'Redefinir senha',
    copyLink: 'Se o botão não funcionar, copie e cole este link no navegador:',
    notYou: 'Se não foi você, pode ignorar este email — sua senha continua a mesma.',
    signature: '— Equipe Sinapse',
  },
  'es-AR': {
    subject: 'Restablecer contraseña — Sinapse',
    hello: 'Hola.',
    asked: 'Recibimos un pedido para restablecer tu contraseña en Sinapse.',
    ifYouText: 'Si fuiste vos, abrí el enlace de abajo para elegir una contraseña nueva. El enlace vale por 1 hora.',
    ifYouHtml: 'Si fuiste vos, hacé clic en el botón de abajo para elegir una contraseña nueva. El enlace vale por 1 hora.',
    button: 'Restablecer contraseña',
    copyLink: 'Si el botón no funciona, copiá y pegá este enlace en el navegador:',
    notYou: 'Si no fuiste vos, podés ignorar este email — tu contraseña sigue siendo la misma.',
    signature: '— Equipo Sinapse',
  },
  en: {
    subject: 'Reset your password — Sinapse',
    hello: 'Hi.',
    asked: 'We received a request to reset your Sinapse password.',
    ifYouText: 'If this was you, open the link below to choose a new password. The link is valid for 1 hour.',
    ifYouHtml: 'If this was you, click the button below to choose a new password. The link is valid for 1 hour.',
    button: 'Reset password',
    copyLink: "If the button doesn't work, copy and paste this link into your browser:",
    notYou: "If this wasn't you, you can ignore this email — your password stays the same.",
    signature: '— The Sinapse team',
  },
};

// O email não leva nada digitado pelo usuário (nem o nome): o cadastro não confirma o
// email, então alguém poderia criar conta com o email de outra pessoa e um "nome" com
// um link, e ela receberia esse texto num email legítimo do Sinapse.
// Jobs enfileirados antes do idioma não trazem `locale`: saem em português, como antes.
export function renderPasswordResetEmail(data: PasswordResetJobData): RenderedMail {
  const locale: AppLocale = data.locale && data.locale in COPY ? data.locale : 'pt-BR';
  const c = COPY[locale];
  const url = escapeHtml(data.resetUrl);

  const text = [c.hello, '', c.asked, c.ifYouText, '', data.resetUrl, '', c.notYou, '', c.signature].join('\n');

  const html = `
<!doctype html>
<html lang="${locale}">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color:#1f2937; max-width:560px; margin:0 auto; padding:24px;">
    <p style="font-size:16px;">${escapeHtml(c.hello)}</p>
    <p>${escapeHtml(c.asked)}</p>
    <p>${escapeHtml(c.ifYouHtml)}</p>
    <p style="text-align:center; margin:28px 0;">
      <a href="${url}" style="background:#0e5c5e; color:#ffffff; padding:12px 20px; border-radius:8px; text-decoration:none; font-weight:600;">${escapeHtml(c.button)}</a>
    </p>
    <p style="font-size:12px; color:#6b7280; word-break:break-all;">${escapeHtml(c.copyLink)}<br>${url}</p>
    <p style="margin-top:24px;">${escapeHtml(c.notYou)}</p>
    <p style="margin-top:24px; color:#6b7280;">${escapeHtml(c.signature)}</p>
  </body>
</html>`.trim();

  return { subject: c.subject, text, html };
}
