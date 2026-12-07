export interface LoginCodeEmail {
  subject: string;
  html: string;
  text: string;
}

export function createLoginCodeEmail(code: string): LoginCodeEmail {
  return {
    subject: 'Tu código de acceso a Mundo Sonoro',
    text: [
      'Hola,',
      '',
      `Tu código de acceso a Mundo Sonoro es: ${code}`,
      '',
      'Este código vence en 10 minutos y solo puede utilizarse una vez.',
      'Si no solicitaste este código, podés ignorar este email.',
      '',
      'Mundo Sonoro',
    ].join('\n'),
    html: `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Tu código de acceso a Mundo Sonoro</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f6ee;color:#171b11;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
      Tu código de acceso a Mundo Sonoro vence en 10 minutos.
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f6ee;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #e1e6d3;border-radius:16px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;background:#0b0d0b;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="font-size:22px;line-height:28px;font-weight:700;color:#ffffff;">
                      <span style="display:inline-block;width:30px;height:30px;margin-right:9px;border-radius:8px;background:#d8fa6d;color:#0b0d0b;text-align:center;line-height:30px;vertical-align:middle;">M</span>
                      Mundo Sonoro
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:40px 32px 36px;">
                <p style="margin:0 0 12px;font-size:16px;line-height:24px;color:#626a57;">Hola,</p>
                <h1 style="margin:0 0 16px;font-size:28px;line-height:36px;color:#171b11;">Tu código de acceso</h1>
                <p style="margin:0 0 28px;font-size:16px;line-height:26px;color:#555c4b;">
                  Usá el siguiente código para ingresar a tu cuenta de Mundo Sonoro:
                </p>
                <div style="margin:0 0 28px;padding:22px 16px;border:1px solid #d8fa6d;border-radius:12px;background:#f0f6dc;text-align:center;">
                  <span style="font-size:36px;line-height:44px;font-weight:700;letter-spacing:10px;color:#3f4f10;">${code}</span>
                </div>
                <p style="margin:0 0 10px;font-size:14px;line-height:22px;color:#555c4b;">
                  Este código vence en <strong style="color:#171b11;">10 minutos</strong> y solo puede utilizarse una vez.
                </p>
                <p style="margin:0;font-size:14px;line-height:22px;color:#626a57;">
                  Si no solicitaste este código, podés ignorar este email. Tu cuenta sigue segura.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 32px;border-top:1px solid #e1e6d3;background:#f5f7ef;">
                <p style="margin:0;font-size:12px;line-height:20px;color:#737969;">
                  Este es un email automático, por favor no respondas a este mensaje.<br />
                  © Mundo Sonoro
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}
