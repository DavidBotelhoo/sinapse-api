import { escapeHtml, renderPasswordResetEmail } from './password-reset';

describe('email de redefinicao de senha', () => {
  const resetUrl = 'http://localhost:3000/redefinir-senha?token=abc_DEF-123';

  it('leva o link nas versoes texto e HTML', () => {
    const mail = renderPasswordResetEmail({ to: 'a@b.com', resetUrl });
    expect(mail.subject).toBe('Redefinição de senha — Sinapse');
    expect(mail.text).toContain(resetUrl);
    expect(mail.html).toContain(`href="${resetUrl}"`);
  });

  it('nao usa nada digitado pelo usuario, nem se vier no job', () => {
    // Jobs antigos na fila ainda trazem firstName; o template ignora.
    const job = {
      to: 'a@b.com',
      resetUrl,
      firstName: '<a href="https://golpe.example">Clique</a>',
    };
    const mail = renderPasswordResetEmail(job);
    expect(mail.html).not.toContain('golpe');
    expect(mail.text).not.toContain('golpe');
  });

  it('sai no idioma pedido', () => {
    const es = renderPasswordResetEmail({ to: 'a@b.com', resetUrl, locale: 'es-AR' });
    expect(es.subject).toBe('Restablecer contraseña — Sinapse');
    expect(es.html).toContain('<html lang="es-AR">');
    expect(es.text).toContain('Si fuiste vos');

    const en = renderPasswordResetEmail({ to: 'a@b.com', resetUrl, locale: 'en' });
    expect(en.subject).toBe('Reset your password — Sinapse');
    expect(en.html).toContain('Reset password');
    expect(en.html).toContain('doesn&#39;t work');
    expect(en.text).toContain(resetUrl);
  });

  it('job sem idioma (enfileirado antes) sai em português', () => {
    const mail = renderPasswordResetEmail({ to: 'a@b.com', resetUrl });
    expect(mail.html).toContain('<html lang="pt-BR">');
  });

  it('escapeHtml', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});
