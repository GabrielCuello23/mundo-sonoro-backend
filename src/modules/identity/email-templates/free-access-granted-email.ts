export interface FreeAccessGrantedEmail {
  subject: string;
  html: string;
  text: string;
}

export function createFreeAccessGrantedEmail(
  recipientName: string,
  months: number,
  freeAccessEndsAt: Date,
): FreeAccessGrantedEmail {
  const safeName = escapeHtml(recipientName);
  const duration = `${months} ${months === 1 ? 'mes' : 'meses'}`;
  const expirationDate = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(freeAccessEndsAt);

  return {
    subject: 'Te otorgamos acceso gratis a Mundo Sonoro',
    text: [
      `Hola ${recipientName},`,
      '',
      `Te otorgamos ${duration} de acceso gratis a tu suscripción de productor en Mundo Sonoro.`,
      `El beneficio estará vigente hasta el ${expirationDate}.`,
      '',
      'No necesitás hacer nada para activarlo. ¡Que disfrutes este tiempo para seguir compartiendo tu música!',
      '',
      'Mundo Sonoro',
    ].join('\n'),
    html: `<!doctype html><html lang="es"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Acceso gratis a Mundo Sonoro</title></head><body style="margin:0;padding:0;background:#f4f6ee;color:#171b11;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f6ee;"><tr><td align="center" style="padding:32px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #e1e6d3;border-radius:16px;overflow:hidden;"><tr><td style="padding:28px 32px;background:#0b0d0b;color:#ffffff;font-size:22px;font-weight:700;">Mundo Sonoro</td></tr><tr><td style="padding:40px 32px 36px;"><p style="margin:0 0 12px;font-size:16px;line-height:24px;color:#626a57;">Hola ${safeName},</p><h1 style="margin:0 0 16px;font-size:28px;line-height:36px;color:#171b11;">Te regalamos tiempo para crear</h1><p style="margin:0 0 24px;font-size:16px;line-height:26px;color:#555c4b;">Te otorgamos <strong>${duration}</strong> de acceso gratis a tu suscripción de productor.</p><div style="margin:0 0 24px;padding:18px 20px;border:1px solid #d9f99d;border-radius:12px;background:#f7fee7;"><p style="margin:0 0 4px;font-size:13px;color:#626a57;">Tu beneficio estará vigente hasta</p><p style="margin:0;font-size:18px;font-weight:700;color:#3f6212;">${expirationDate}</p></div><p style="margin:0;font-size:14px;line-height:22px;color:#626a57;">No necesitás hacer nada para activarlo. ¡Que disfrutes este tiempo para seguir compartiendo tu música!</p></td></tr><tr><td style="padding:22px 32px;border-top:1px solid #e1e6d3;background:#f5f7ef;"><p style="margin:0;font-size:12px;line-height:20px;color:#737969;">Este es un email automático de Mundo Sonoro.</p></td></tr></table></td></tr></table></body></html>`,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => {
    const escaped: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;',
    };
    return escaped[character] ?? character;
  });
}
