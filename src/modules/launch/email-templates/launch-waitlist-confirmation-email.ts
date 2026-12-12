type LaunchWaitlistLanguage = 'es' | 'en' | 'pt' | 'it' | 'de' | 'fr';
type LaunchWaitlistRole = 'BUYER' | 'PRODUCER';

interface LaunchWaitlistConfirmationEmailInput {
  language: LaunchWaitlistLanguage;
  role: LaunchWaitlistRole;
  benefitCode: string | null;
  launchAt: Date;
}

export interface LaunchWaitlistConfirmationEmail {
  subject: string;
  text: string;
  html: string;
}

const copy = {
  es: {
    subject: 'Ya estás en la lista de Mundo Sonoro',
    title: 'Te avisaremos cuando llegue el lanzamiento',
    intro:
      'Recibimos tu email y te avisaremos cuando la plataforma esté por salir y cuando ya esté disponible en producción.',
    date: 'Fecha prevista de lanzamiento',
    codeLabel: 'Tu código de 6 meses gratis',
    codeHint:
      'Guardalo: ingresalo al registrarte como productor para activar tu beneficio. Es de un solo uso.',
    buyerHint:
      'Cuando abramos la plataforma, te enviaremos otro aviso para que puedas entrar entre las primeras cuentas.',
    footer: 'Este es un email automático de Mundo Sonoro.',
  },
  en: {
    subject: 'You are on the Mundo Sonoro waitlist',
    title: 'We will let you know when launch arrives',
    intro:
      'We received your email. We will let you know when the platform is about to launch and when it is live in production.',
    date: 'Expected launch date',
    codeLabel: 'Your 6-month free code',
    codeHint:
      'Save it and enter it when you register as a producer to activate your benefit. It can be used once.',
    buyerHint:
      'When we open the platform, we will send another notice so you can join among the first accounts.',
    footer: 'This is an automated email from Mundo Sonoro.',
  },
  pt: {
    subject: 'Você está na lista do Mundo Sonoro',
    title: 'Avisaremos quando o lançamento chegar',
    intro:
      'Recebemos seu email. Avisaremos quando a plataforma estiver prestes a ser lançada e quando estiver disponível em produção.',
    date: 'Data prevista de lançamento',
    codeLabel: 'Seu código de 6 meses grátis',
    codeHint:
      'Guarde-o e informe-o ao se cadastrar como produtor para ativar seu benefício. Ele pode ser usado uma vez.',
    buyerHint:
      'Quando abrirmos a plataforma, enviaremos outro aviso para que você possa entrar entre as primeiras contas.',
    footer: 'Este é um email automático do Mundo Sonoro.',
  },
  it: {
    subject: 'Sei nella lista d’attesa di Mundo Sonoro',
    title: 'Ti avviseremo quando arriverà il lancio',
    intro:
      'Abbiamo ricevuto la tua email. Ti avviseremo quando la piattaforma sarà prossima al lancio e quando sarà disponibile in produzione.',
    date: 'Data prevista del lancio',
    codeLabel: 'Il tuo codice per 6 mesi gratis',
    codeHint:
      'Conservalo e inseriscilo quando ti registri come produttore per attivare il beneficio. Può essere usato una volta.',
    buyerHint:
      'Quando apriremo la piattaforma, ti invieremo un altro avviso per permetterti di entrare tra i primi account.',
    footer: 'Questa è un’email automatica di Mundo Sonoro.',
  },
  de: {
    subject: 'Du stehst auf der Mundo-Sonoro-Warteliste',
    title: 'Wir informieren dich zum Start',
    intro:
      'Wir haben deine E-Mail erhalten. Wir informieren dich kurz vor dem Start und sobald die Plattform produktiv verfügbar ist.',
    date: 'Voraussichtlicher Starttermin',
    codeLabel: 'Dein Code für 6 kostenlose Monate',
    codeHint:
      'Bewahre ihn auf und gib ihn bei der Registrierung als Produzent ein, um den Vorteil zu aktivieren. Er ist einmalig verwendbar.',
    buyerHint:
      'Wenn wir die Plattform öffnen, senden wir dir eine weitere Nachricht, damit du zu den ersten Konten gehören kannst.',
    footer: 'Dies ist eine automatische E-Mail von Mundo Sonoro.',
  },
  fr: {
    subject: 'Vous êtes sur la liste Mundo Sonoro',
    title: 'Nous vous préviendrons au lancement',
    intro:
      'Nous avons reçu votre email. Nous vous préviendrons à l’approche du lancement et lorsque la plateforme sera disponible en production.',
    date: 'Date prévue du lancement',
    codeLabel: 'Votre code pour 6 mois gratuits',
    codeHint:
      'Conservez-le et saisissez-le lors de votre inscription comme producteur pour activer votre avantage. Il est utilisable une seule fois.',
    buyerHint:
      'À l’ouverture de la plateforme, nous vous enverrons un autre avis pour vous permettre de rejoindre les premiers comptes.',
    footer: 'Ceci est un email automatique de Mundo Sonoro.',
  },
} satisfies Record<LaunchWaitlistLanguage, Record<string, string>>;

export function createLaunchWaitlistConfirmationEmail({
  language,
  role,
  benefitCode,
  launchAt,
}: LaunchWaitlistConfirmationEmailInput): LaunchWaitlistConfirmationEmail {
  const selectedCopy = copy[language];
  const launchDate = new Intl.DateTimeFormat(language === 'es' ? 'es-AR' : language, {
    dateStyle: 'long',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(launchAt);
  const codeBlock =
    role === 'PRODUCER' && benefitCode
      ? `\n${selectedCopy.codeLabel}: ${benefitCode}\n${selectedCopy.codeHint}`
      : `\n${selectedCopy.buyerHint}`;
  const safe = {
    intro: escapeHtml(selectedCopy.intro),
    date: escapeHtml(launchDate),
    codeLabel: escapeHtml(selectedCopy.codeLabel),
    codeHint: escapeHtml(selectedCopy.codeHint),
    buyerHint: escapeHtml(selectedCopy.buyerHint),
    code: escapeHtml(benefitCode ?? ''),
    footer: escapeHtml(selectedCopy.footer),
    title: escapeHtml(selectedCopy.title),
  };
  const htmlCode =
    role === 'PRODUCER' && benefitCode
      ? `<div style="margin:24px 0;padding:20px;border:1px solid #d9f99d;border-radius:12px;background:#f7fee7;text-align:center"><p style="margin:0 0 8px;font-size:13px;color:#626a57">${safe.codeLabel}</p><p style="margin:0;font-size:32px;line-height:40px;font-weight:700;letter-spacing:8px;color:#3f6212">${safe.code}</p><p style="margin:12px 0 0;font-size:13px;line-height:20px;color:#626a57">${safe.codeHint}</p></div>`
      : `<p style="margin:24px 0 0;font-size:14px;line-height:22px;color:#626a57">${safe.buyerHint}</p>`;

  return {
    subject: selectedCopy.subject,
    text: [
      selectedCopy.title,
      '',
      selectedCopy.intro,
      '',
      `${selectedCopy.date}: ${launchDate}`,
      codeBlock,
      '',
      selectedCopy.footer,
    ].join('\n'),
    html: `<!doctype html><html lang="${language}"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${safe.title}</title></head><body style="margin:0;padding:32px 16px;background:#f4f6ee;color:#171b11;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#fff;border:1px solid #e1e6d3;border-radius:16px;overflow:hidden"><tr><td style="padding:24px 28px;background:#0b0d0b;color:#fff;font-size:21px;font-weight:700">Mundo Sonoro</td></tr><tr><td style="padding:34px 28px"><h1 style="margin:0 0 16px;font-size:26px;line-height:34px">${safe.title}</h1><p style="margin:0;line-height:26px;color:#555c4b">${safe.intro}</p><p style="margin:22px 0 0;font-size:14px;color:#626a57"><strong>${escapeHtml(selectedCopy.date)}:</strong> ${safe.date}</p>${htmlCode}</td></tr><tr><td style="padding:18px 28px;border-top:1px solid #e1e6d3;background:#f5f7ef;font-size:12px;color:#737969">${safe.footer}</td></tr></table></td></tr></table></body></html>`,
  };
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ??
      character,
  );
}
