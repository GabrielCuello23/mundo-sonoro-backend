import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthProvider, ProducerSubscriptionStatus, User, UserRole } from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { hash, compare } from 'bcryptjs';
import { PrismaService } from '../../database/prisma.service';
import { EmailCodeRequestDto, EmailCodeVerifyDto } from './dto/email-code.dto';
import { PasswordLoginDto } from './dto/password-login.dto';
import { RegisterDto } from './dto/register.dto';
import { EmailVerificationDto } from './dto/email-verification.dto';
import { createLoginCodeEmail } from './email-templates/login-code-email';
import { createEmailVerificationEmail } from './email-templates/email-verification-email';
import { FilesService } from '../files/files.service';
import { createReferralCode } from '../rewards/reward-code';

export interface PublicUser {
  id: string;
  email: string;
  username: string | null;
  displayName: string;
  storeName: string | null;
  bio: string | null;
  role: UserRole;
  emailVerified: boolean;
  avatarUrl: string | null;
  musicPreferences: string[];
  surpriseMe: boolean;
}

export interface AuthResult {
  user: PublicUser;
  token: string;
}

@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly files: FilesService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    const email = this.normalizeEmail(dto.email);
    const requestedRole = dto.role ?? UserRole.BUYER;
    const existing = await this.prisma.user.findUnique({
      where: { email },
      include: { identities: true },
    });

    if (existing?.identities.some((identity) => identity.provider === AuthProvider.PASSWORD)) {
      throw new BadRequestException('Ya existe una cuenta con ese email');
    }

    const passwordHash = await hash(dto.password, 12);
    const nextRole = existing
      ? existing.role === UserRole.BUYER && requestedRole === UserRole.PRODUCER
        ? UserRole.PRODUCER
        : existing.role
      : requestedRole;
    const user = existing
      ? await this.prisma.user.update({
          where: { id: existing.id },
          data: {
            username:
              existing.username ?? (await this.uniqueUsername(dto.displayName, email, existing.id)),
            displayName: dto.displayName.trim(),
            role: nextRole,
            ...(nextRole === UserRole.PRODUCER && !existing.referralCode ? { referralCode: createReferralCode() } : {}),
            ...(dto.musicPreferences !== undefined ? { musicPreferences: this.normalizeMusicPreferences(dto.musicPreferences) } : {}),
            ...(dto.surpriseMe !== undefined ? { surpriseMe: dto.surpriseMe } : {}),
            identities: {
              create: {
                provider: AuthProvider.PASSWORD,
                providerAccountId: email,
                providerEmail: email,
                passwordHash,
              },
            },
          },
        })
      : await this.prisma.user.create({
          data: {
            email,
            username: await this.uniqueUsername(dto.displayName, email),
            displayName: dto.displayName.trim(),
            role: nextRole,
            referralCode: nextRole === UserRole.PRODUCER ? createReferralCode() : undefined,
            musicPreferences: this.normalizeMusicPreferences(dto.musicPreferences ?? []),
            surpriseMe: dto.surpriseMe ?? false,
            emailVerifiedAt: null,
            identities: {
              create: {
                provider: AuthProvider.PASSWORD,
                providerAccountId: email,
                providerEmail: email,
                passwordHash,
              },
            },
          },
        });

    if (user.role === UserRole.PRODUCER) {
      const trialStartedAt = new Date();
      const trialEndsAt = new Date(trialStartedAt.getTime() + 7 * 24 * 60 * 60 * 1000);
      await this.prisma.producerSubscription.upsert({
        where: { userId: user.id },
        create: {
          userId: user.id,
          // Every new producer starts on the free seven-day plan.
          status: ProducerSubscriptionStatus.TRIAL,
          trialStartedAt,
          trialEndsAt,
          monthlyPriceCents: 1_500_000,
          currency: 'ARS',
        },
        update: {},
      });
    }

    return this.withSession(user, 'register');
  }

  async loginWithPassword(dto: PasswordLoginDto): Promise<AuthResult> {
    const email = this.normalizeEmail(dto.email);
    const identity = await this.prisma.authIdentity.findUnique({
      where: {
        provider_providerAccountId: { provider: AuthProvider.PASSWORD, providerAccountId: email },
      },
      include: { user: true },
    });

    if (!identity?.passwordHash || !(await compare(dto.password, identity.passwordHash))) {
      throw new UnauthorizedException('Email o contraseña inválidos');
    }
    if (!identity.user.isActive) throw new UnauthorizedException('La cuenta está desactivada');

    await this.prisma.authIdentity.update({
      where: { id: identity.id },
      data: { lastLoginAt: new Date() },
    });
    return this.withSession(identity.user, 'password-login');
  }

  async requestLoginCode(
    dto: EmailCodeRequestDto,
  ): Promise<{ message: string; devCode?: string; delivery: 'resend' | 'development' }> {
    const email = this.normalizeEmail(dto.email);
    const code = randomInt(100000, 1000000).toString();
    const codeHash = this.digest(code);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await this.prisma.loginCode.updateMany({
      where: { email, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    await this.prisma.loginCode.create({ data: { email, codeHash, expiresAt } });

    const delivery = await this.sendLoginCode(email, code);
    const exposeDevCode =
      delivery === 'development' && this.config.get<boolean>('auth.exposeDevCode') === true;
    return {
      message: 'Si el email es válido, recibirás un código de acceso.',
      delivery,
      ...(exposeDevCode ? { devCode: code } : {}),
    };
  }

  async verifyLoginCode(dto: EmailCodeVerifyDto): Promise<AuthResult> {
    const email = this.normalizeEmail(dto.email);
    const latestCode = await this.prisma.loginCode.findFirst({
      where: { email, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });

    if (!latestCode || !this.constantTimeEquals(latestCode.codeHash, this.digest(dto.code))) {
      if (latestCode)
        await this.prisma.loginCode.update({
          where: { id: latestCode.id },
          data: { attempts: { increment: 1 } },
        });
      throw new UnauthorizedException('El código es inválido o expiró');
    }

    await this.prisma.loginCode.update({
      where: { id: latestCode.id },
      data: { consumedAt: new Date() },
    });
    let user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      user = await this.prisma.user.create({
        data: {
          email,
          username: await this.uniqueUsername(email.split('@')[0], email),
          displayName: email.split('@')[0],
          emailVerifiedAt: new Date(),
          identities: {
            create: {
              provider: AuthProvider.EMAIL_CODE,
              providerAccountId: email,
              providerEmail: email,
              lastLoginAt: new Date(),
            },
          },
        },
      });
    } else {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          username: user.username ?? (await this.uniqueUsername(user.displayName, email, user.id)),
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
        },
      });
      await this.prisma.authIdentity.upsert({
        where: {
          provider_providerAccountId: {
            provider: AuthProvider.EMAIL_CODE,
            providerAccountId: email,
          },
        },
        create: {
          provider: AuthProvider.EMAIL_CODE,
          providerAccountId: email,
          providerEmail: email,
          userId: user.id,
          lastLoginAt: new Date(),
        },
        update: { lastLoginAt: new Date(), userId: user.id },
      });
    }
    if (!user.isActive) throw new UnauthorizedException('La cuenta está desactivada');
    return this.withSession(user, 'email-code-login');
  }

  async requestEmailVerification(
    userId: string,
  ): Promise<{ message: string; devCode?: string; delivery: 'resend' | 'development' }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Sesión inválida o expirada');
    if (user.emailVerifiedAt)
      return { message: 'El email ya está verificado.', delivery: 'development' };

    const code = randomInt(100000, 1000000).toString();
    await this.prisma.emailVerificationCode.updateMany({
      where: { userId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    await this.prisma.emailVerificationCode.create({
      data: {
        userId,
        email: user.email,
        codeHash: this.digest(code),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const delivery = await this.sendEmail(user.email, code, createEmailVerificationEmail);
    const exposeDevCode =
      delivery === 'development' && this.config.get<boolean>('auth.exposeDevCode') === true;
    return {
      message: 'Te enviamos un código para verificar tu email.',
      delivery,
      ...(exposeDevCode ? { devCode: code } : {}),
    };
  }

  async verifyEmailVerification(userId: string, dto: EmailVerificationDto): Promise<AuthResult> {
    const latestCode = await this.prisma.emailVerificationCode.findFirst({
      where: { userId, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!latestCode || !this.constantTimeEquals(latestCode.codeHash, this.digest(dto.code))) {
      if (latestCode)
        await this.prisma.emailVerificationCode.update({
          where: { id: latestCode.id },
          data: { attempts: { increment: 1 } },
        });
      throw new UnauthorizedException('El código es inválido o expiró');
    }
    await this.prisma.$transaction([
      this.prisma.emailVerificationCode.update({
        where: { id: latestCode.id },
        data: { consumedAt: new Date() },
      }),
      this.prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } }),
    ]);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Sesión inválida o expirada');
    return this.withSession(user, 'email-verification');
  }

  getGoogleAuthorizationUrl(): string {
    const clientId = this.config.get<string>('google.clientId');
    const redirectUri = this.config.getOrThrow<string>('google.redirectUri');
    if (!clientId) throw new BadRequestException('Google OAuth todavía no está configurado');
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
    }).toString();
    return url.toString();
  }

  async loginWithGoogle(code: string): Promise<AuthResult> {
    const clientId = this.config.get<string>('google.clientId');
    const clientSecret = this.config.get<string>('google.clientSecret');
    const redirectUri = this.config.getOrThrow<string>('google.redirectUri');
    if (!clientId || !clientSecret)
      throw new BadRequestException('Google OAuth todavía no está configurado');

    const client = new OAuth2Client(clientId, clientSecret, redirectUri);
    const { tokens } = await client.getToken(code);
    if (!tokens.id_token) throw new UnauthorizedException('Google no devolvió un id_token');
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email || payload.email_verified !== true)
      throw new UnauthorizedException('La identidad de Google no está verificada');

    let identity = await this.prisma.authIdentity.findUnique({
      where: {
        provider_providerAccountId: {
          provider: AuthProvider.GOOGLE,
          providerAccountId: payload.sub,
        },
      },
      include: { user: true },
    });
    if (!identity) {
      const existingUser = await this.prisma.user.findUnique({
        where: { email: this.normalizeEmail(payload.email) },
      });
      const user =
        existingUser ??
        (await this.prisma.user.create({
          data: {
            email: this.normalizeEmail(payload.email),
            username: await this.uniqueUsername(
              payload.name ?? payload.email.split('@')[0],
              payload.email,
            ),
            displayName: payload.name ?? payload.email.split('@')[0],
            emailVerifiedAt: new Date(),
          },
        }));
      identity = await this.prisma.authIdentity.create({
        data: {
          userId: user.id,
          provider: AuthProvider.GOOGLE,
          providerAccountId: payload.sub,
          providerEmail: this.normalizeEmail(payload.email),
          lastLoginAt: new Date(),
        },
        include: { user: true },
      });
    } else {
      if (!identity.user.username) {
        await this.prisma.user.update({
          where: { id: identity.user.id },
          data: {
            username: await this.uniqueUsername(
              identity.user.displayName,
              identity.user.email,
              identity.user.id,
            ),
          },
        });
      }
      await this.prisma.authIdentity.update({
        where: { id: identity.id },
        data: { lastLoginAt: new Date(), providerEmail: this.normalizeEmail(payload.email) },
      });
    }
    if (!identity.user.isActive) throw new UnauthorizedException('La cuenta está desactivada');
    return this.withSession(identity.user, 'google-login');
  }

  async userFromToken(token: string): Promise<PublicUser> {
    try {
      const payload = jwt.verify(token, this.jwtSecret()) as jwt.JwtPayload;
      if (!payload.sub) throw new Error('Missing subject');
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
      if (!user || !user.isActive) throw new Error('Inactive user');
      return await this.publicUser(user);
    } catch {
      throw new UnauthorizedException('Sesión inválida o expirada');
    }
  }

  async logout(): Promise<void> {
    return Promise.resolve();
  }

  private async withSession(user: User, reason: string): Promise<AuthResult> {
    const token = jwt.sign(
      {
        email: user.email,
        role: user.role,
        displayName: user.displayName,
        reason,
      },
      this.jwtSecret(),
      {
        subject: user.id,
        expiresIn: this.config.get<number>('auth.sessionTtlSeconds') ?? 604800,
      },
    );
    return { user: await this.publicUser(user), token };
  }

  private async publicUser(user: User): Promise<PublicUser> {
    const hydrated = await this.prisma.user.findUnique({
      where: { id: user.id },
      include: { avatarAsset: true },
    });
    const avatar =
      hydrated?.avatarAsset && hydrated.avatarAsset.status === 'READY'
        ? await this.files.withUrl(hydrated.avatarAsset)
        : null;
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      storeName: user.storeName,
      bio: user.bio,
      role: user.role,
      emailVerified: Boolean(user.emailVerifiedAt),
      avatarUrl: avatar?.imageUrl ?? null,
      musicPreferences: hydrated?.musicPreferences ?? user.musicPreferences,
      surpriseMe: hydrated?.surpriseMe ?? user.surpriseMe,
    };
  }

  private jwtSecret(): string {
    return this.config.getOrThrow<string>('auth.jwtSecret');
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private normalizeMusicPreferences(preferences: string[]) {
    return [...new Set(preferences.map((preference) => preference.trim()).filter(Boolean))].slice(0, 12);
  }

  private digest(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private constantTimeEquals(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async uniqueUsername(
    displayName: string,
    email: string,
    excludeUserId?: string,
  ): Promise<string> {
    const base = this.slugify(displayName) || this.slugify(email.split('@')[0]) || 'producer';
    let candidate = base.slice(0, 70);
    let suffix = 2;
    while (true) {
      const existing = await this.prisma.user.findUnique({ where: { username: candidate } });
      if (!existing || existing.id === excludeUserId) return candidate;
      candidate = `${base.slice(0, 70 - String(suffix).length - 1)}-${suffix}`;
      suffix += 1;
    }
  }

  slugify(value: string): string {
    return value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private async sendLoginCode(email: string, code: string): Promise<'resend' | 'development'> {
    return this.sendEmail(email, code, createLoginCodeEmail);
  }

  async sendFreeDownload(
    email: string,
    name: string,
    beatTitle: string,
    downloadUrl: string,
  ): Promise<'resend' | 'development'> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey) return 'development';
    const safeName = this.escapeHtml(name);
    const safeTitle = this.escapeHtml(beatTitle);
    const safeUrl = this.escapeHtml(downloadUrl);
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: this.config.getOrThrow<string>('email.from'),
        to: [email],
        subject: `Tu descarga gratuita: ${beatTitle}`,
        text: `Hola ${name}, descargá tu beat "${beatTitle}" desde este enlace: ${downloadUrl}`,
        html: `<p>Hola ${safeName},</p><p>Tu descarga gratuita de <strong>${safeTitle}</strong> está lista.</p><p><a href="${safeUrl}">Descargar beat</a></p>`,
      }),
    });
    if (!response.ok) {
      this.logger.warn(`Resend no pudo enviar la descarga gratuita: ${response.status}`);
      return 'development';
    }
    return 'resend';
  }

  private async sendEmail(
    email: string,
    code: string,
    template: (code: string) => { subject: string; html: string; text: string },
  ): Promise<'resend' | 'development'> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey) {
      if (this.config.get<boolean>('auth.exposeDevCode') === true) return 'development';
      throw new ServiceUnavailableException('El proveedor de email no está configurado');
    }

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...template(code),
        from: this.config.getOrThrow<string>('email.from'),
        to: [email],
      }),
    });
    if (!response.ok) {
      const details = await response.text();
      this.logger.error(`Resend rechazó el email: ${response.status} ${details}`);
      throw new ServiceUnavailableException('No se pudo enviar el código de acceso');
    }
    return 'resend';
  }

  private escapeHtml(value: string): string {
    return value.replace(
      /[&<>'"]/g,
      (character) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ??
        character,
    );
  }
}
