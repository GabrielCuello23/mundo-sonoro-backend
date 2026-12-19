import { claimVerifiedPurchases } from '../purchases/claim-verified-purchases';
import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuthProvider,
  LaunchWaitlistRole,
  LegalDocumentType,
  ProducerPlan,
  ProducerSubscriptionStatus,
  Prisma,
  User,
  UserRole,
} from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { hash, compare } from 'bcryptjs';
import { PrismaService } from '../../database/prisma.service';
import { EmailCodeRequestDto, EmailCodeVerifyDto } from './dto/email-code.dto';
import { PasswordLoginDto } from './dto/password-login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { RegisterDto } from './dto/register.dto';
import { EmailVerificationDto } from './dto/email-verification.dto';
import { AdminMfaDto } from './dto/admin-mfa.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { QuickAdminLoginDto } from './dto/quick-admin-login.dto';
import { createLoginCodeEmail } from './email-templates/login-code-email';
import { createEmailVerificationEmail } from './email-templates/email-verification-email';
import { createFreeAccessGrantedEmail } from './email-templates/free-access-granted-email';
import { FilesService } from '../files/files.service';
import { createReferralCode } from '../rewards/reward-code';
import {
  addCalendarMonths,
  PRODUCER_PLAN_PRICES,
} from '../subscriptions/subscription-ticket.utils';

const sessionUserSelect = {
  id: true,
  email: true,
  username: true,
  displayName: true,
  storeName: true,
  bio: true,
  role: true,
  isActive: true,
  emailVerifiedAt: true,
  musicPreferences: true,
  surpriseMe: true,
} satisfies Prisma.UserSelect;
type SessionUserRecord = Prisma.UserGetPayload<{ select: typeof sessionUserSelect }>;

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

export interface SessionContext {
  ipAddress?: string;
  userAgent?: string;
  countryCode?: string;
}

const LEGAL_DOCUMENT_VERSIONS = {
  terms: '2026-12-02',
  privacy: '2026-12-02',
} as const;
const BETA_ACCOUNT_LIMIT = 500;

@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly files: FilesService,
  ) {}

  async register(dto: RegisterDto, context?: SessionContext): Promise<AuthResult> {
    if (!dto.acceptedLegalDocuments) {
      throw new BadRequestException(
        'Debés aceptar los Términos de uso y la Política de privacidad para crear una cuenta.',
      );
    }
    const email = this.normalizeEmail(dto.email);
    const requestedRole = dto.role ?? UserRole.BUYER;
    const existing = await this.prisma.user.findUnique({
      where: { email },
      include: { identities: true },
    });

    if (existing) {
      // Never attach a new credential to an existing account from a public
      // registration request. Account linking must happen from an authenticated
      // flow or after proving control of the email address.
      throw new BadRequestException('Ya existe una cuenta con ese email');
    }

    const passwordHash = await hash(dto.password, 12);
    const nextRole = requestedRole;
    const ticketCode = dto.subscriptionTicketCode?.trim();
    if (ticketCode && nextRole !== UserRole.PRODUCER) {
      throw new BadRequestException(
        'El código de productor solo puede usarse en una cuenta de productor.',
      );
    }
    let username = await this.uniqueUsername(dto.displayName, email);
    let waitlistAccessEndsAt: Date | null = null;
    let user: User | null = null;
    const maxRegistrationAttempts = 8;
    for (let attempt = 0; attempt < maxRegistrationAttempts; attempt += 1) {
      try {
        user = await this.prisma.$transaction(
          async (transaction) => {
            const accountCount = await transaction.user.count({
              where: { role: { in: [UserRole.BUYER, UserRole.PRODUCER] } },
            });
            if (accountCount >= BETA_ACCOUNT_LIMIT) {
              throw new BadRequestException(
                'La beta está llena. Alcanzamos el límite de 500 cuentas.',
              );
            }
            const waitlistEntry = await transaction.launchWaitlistEntry.findUnique({
              where: { email },
              select: { role: true, benefitCode: true },
            });
            if (
              ticketCode &&
              waitlistEntry?.benefitCode &&
              ticketCode !== waitlistEntry.benefitCode
            ) {
              throw new BadRequestException(
                'El código no corresponde al email de la lista de espera.',
              );
            }
            // New waitlist producers receive a one-time ticket by email. The fallback
            // keeps the original benefit for entries created before ticket issuance
            // was introduced, when no code is stored yet.
            const waitlistFreeMonths =
              waitlistEntry?.role === LaunchWaitlistRole.PRODUCER && !waitlistEntry.benefitCode
                ? 6
                : null;
            const ticket = ticketCode
              ? await transaction.producerSubscriptionTicket.findUnique({
                  where: { code: ticketCode },
                })
              : null;
            if (ticketCode && !ticket) {
              throw new BadRequestException('El código no existe o no es válido.');
            }
            if (ticket?.usedAt) throw new BadRequestException('Este código ya fue utilizado.');
            if (ticket?.accessDurationMonths === 6) {
              const producerCount = await transaction.user.count({
                where: { role: UserRole.PRODUCER },
              });
              const sixMonthPromoProducerLimit =
                this.config.get<number>('launch.sixMonthPromoProducerLimit') ?? 200;
              if (producerCount >= sixMonthPromoProducerLimit) {
                throw new BadRequestException({
                  code: 'SIX_MONTH_PROMO_LIMIT_REACHED',
                  message: 'SIX_MONTH_PROMO_LIMIT_REACHED',
                });
              }
            }
            const createdUser = await transaction.user.create({
              data: {
                email,
                username,
                displayName: dto.displayName.trim(),
                countryCode: dto.countryCode?.toUpperCase(),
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

            if (createdUser.role === UserRole.PRODUCER) {
              const startedAt = new Date();
              const trialEndsAt = new Date(startedAt.getTime() + 7 * 24 * 60 * 60 * 1000);
              const freeAccessEndsAt = ticket
                ? addCalendarMonths(startedAt, ticket.accessDurationMonths)
                : waitlistFreeMonths
                  ? addCalendarMonths(startedAt, waitlistFreeMonths)
                  : null;
              const freeAccessBeatLimit = ticket
                ? ticket.beatLimit
                : waitlistFreeMonths
                  ? (
                      await transaction.producerSubscriptionSettings.upsert({
                        where: { id: 1 },
                        update: {},
                        create: { id: 1, freeAccessBeatLimit: 20 },
                        select: { freeAccessBeatLimit: true },
                      })
                    ).freeAccessBeatLimit
                  : null;
              if (waitlistFreeMonths && !ticket) waitlistAccessEndsAt = freeAccessEndsAt;
              const subscription = await transaction.producerSubscription.create({
                data: {
                  userId: createdUser.id,
                  status:
                    ticket || waitlistFreeMonths
                      ? ProducerSubscriptionStatus.ACTIVE
                      : ProducerSubscriptionStatus.TRIAL,
                  plan: ticket?.plan ?? ProducerPlan.MONTHLY,
                  trialStartedAt: startedAt,
                  trialEndsAt: ticket || waitlistFreeMonths ? startedAt : trialEndsAt,
                  freeAccessEndsAt: freeAccessEndsAt ?? undefined,
                  freeAccessBeatLimit: freeAccessBeatLimit ?? undefined,
                  currentPeriodStartedAt: ticket || waitlistFreeMonths ? startedAt : undefined,
                  currentPeriodEndsAt: freeAccessEndsAt ?? undefined,
                  monthlyPriceCents: PRODUCER_PLAN_PRICES[ticket?.plan ?? ProducerPlan.MONTHLY],
                  currency: 'ARS',
                  lastPaymentStatus: ticket
                    ? 'free_ticket'
                    : waitlistFreeMonths
                      ? 'free_waitlist'
                      : undefined,
                  lastPaymentAt: ticket || waitlistFreeMonths ? startedAt : undefined,
                  lastPaymentRaw: ticket
                    ? { source: 'registration_ticket' }
                    : waitlistFreeMonths
                      ? { source: 'launch_waitlist' }
                      : undefined,
                },
              });

              if (ticket) {
                const claimed = await transaction.producerSubscriptionTicket.updateMany({
                  where: { id: ticket.id, usedAt: null },
                  data: { usedAt: startedAt, usedById: createdUser.id },
                });
                if (claimed.count !== 1)
                  throw new BadRequestException('Este código ya fue utilizado.');
                await transaction.producerSubscription.update({
                  where: { id: subscription.id },
                  data: { lastPaymentRaw: { source: 'registration_ticket', ticketId: ticket.id } },
                });
              }
            }

            await transaction.legalConsent.createMany({
              data: [
                {
                  userId: createdUser.id,
                  document: LegalDocumentType.TERMS,
                  version: LEGAL_DOCUMENT_VERSIONS.terms,
                  ipAddress: context?.ipAddress,
                  userAgent: context?.userAgent,
                },
                {
                  userId: createdUser.id,
                  document: LegalDocumentType.PRIVACY,
                  version: LEGAL_DOCUMENT_VERSIONS.privacy,
                  ipAddress: context?.ipAddress,
                  userAgent: context?.userAgent,
                },
              ],
            });

            return createdUser;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        break;
      } catch (error) {
        const fields = this.prismaUniqueConstraintFields(error);
        if (
          fields.some((field) => field.includes('email') || field.includes('providerAccountId'))
        ) {
          throw new BadRequestException('Ya existe una cuenta con ese email');
        }
        const serializationConflict = this.isPrismaErrorCode(error, 'P2034');
        const retryable =
          serializationConflict ||
          fields.some((field) => field.includes('username') || field.includes('referralCode'));
        if (!retryable) throw error;
        if (attempt === maxRegistrationAttempts - 1) {
          if (serializationConflict) {
            throw new ServiceUnavailableException(
              'El registro está temporalmente ocupado. Probá nuevamente en unos segundos.',
            );
          }
          throw error;
        }
        if (fields.some((field) => field.includes('username'))) {
          username = await this.uniqueUsername(dto.displayName, email);
        }
        const backoffMs = Math.min(500, 50 * 2 ** attempt) + randomInt(0, 75);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
    if (!user) throw new ServiceUnavailableException('No se pudo completar el registro.');

    if (waitlistAccessEndsAt) {
      void this.sendFreeAccessGrantedEmail(user.email, user.displayName, 6, waitlistAccessEndsAt);
    }

    return this.withSession(user, 'register', context);
  }

  async loginWithPassword(
    dto: PasswordLoginDto,
    context?: SessionContext,
  ): Promise<AuthResult | { requiresMfa: true; challengeId: string; devCode?: string }> {
    const email = this.normalizeEmail(dto.email);
    const keys = this.rateLimitKeys('password', email, context?.ipAddress);
    await this.assertRateLimit(keys, this.config.get<number>('auth.loginMaxAttempts') ?? 5);
    const identity = await this.prisma.authIdentity.findUnique({
      where: {
        provider_providerAccountId: { provider: AuthProvider.PASSWORD, providerAccountId: email },
      },
      include: { user: true },
    });

    if (!identity?.passwordHash || !(await compare(dto.password, identity.passwordHash))) {
      await this.recordRateLimitFailure(keys);
      throw new UnauthorizedException('Email o contraseña inválidos');
    }
    if (!identity.user.isActive) {
      await this.recordRateLimitFailure(keys);
      throw new UnauthorizedException('La cuenta está desactivada');
    }
    await this.clearRateLimit(keys);

    await this.prisma.authIdentity.update({
      where: { id: identity.id },
      data: { lastLoginAt: new Date() },
    });
    if (this.isAdminRole(identity.user.role)) {
      const code = randomInt(100000, 1000000).toString();
      const challenge = await this.prisma.adminLoginChallenge.create({
        data: {
          userId: identity.user.id,
          codeHash: this.digest(code),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      });
      const delivery = await this.sendLoginCode(email, code);
      return {
        requiresMfa: true,
        challengeId: challenge.id,
        ...(delivery === 'development' && this.config.get<boolean>('auth.exposeDevCode')
          ? { devCode: code }
          : {}),
      };
    }
    return this.withSession(identity.user, 'password-login', context);
  }

  async verifyAdminMfa(dto: AdminMfaDto, context?: SessionContext): Promise<AuthResult> {
    const challenge = await this.prisma.adminLoginChallenge.findUnique({
      where: { id: dto.challengeId },
    });
    const now = new Date();
    if (!challenge || challenge.consumedAt || challenge.expiresAt <= now || challenge.attempts >= 5)
      throw new UnauthorizedException('El código es inválido o expiró');
    if (!this.constantTimeEquals(challenge.codeHash, this.digest(dto.code))) {
      await this.prisma.adminLoginChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException('El código es inválido o expiró');
    }
    const consumed = await this.prisma.adminLoginChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) throw new UnauthorizedException('El código es inválido o expiró');
    const user = await this.prisma.user.findUnique({ where: { id: challenge.userId } });
    if (!user?.isActive || !this.isAdminRole(user.role))
      throw new UnauthorizedException('Sesión inválida');
    return this.withSession(user, 'admin-mfa', context);
  }

  async quickAdminLogin(dto: QuickAdminLoginDto, context?: SessionContext): Promise<AuthResult> {
    if (this.config.get<string>('app.nodeEnv') !== 'development') {
      throw new ServiceUnavailableException('El acceso rápido no está disponible');
    }
    const pinHash = this.config.get<string>('auth.quickAdminPinHash');
    if (!pinHash || !/^[a-f0-9]{64}$/.test(pinHash)) {
      throw new ServiceUnavailableException('El acceso rápido no está disponible');
    }
    const email = this.normalizeEmail(dto.email);
    const keys = this.rateLimitKeys('admin-quick', email, context?.ipAddress);
    await this.assertRateLimit(keys, this.config.get<number>('auth.loginMaxAttempts') ?? 5);
    const user = await this.prisma.user.findUnique({ where: { email } });
    const validPin = this.constantTimeEquals(pinHash, this.digest(dto.pin));
    if (!validPin || !user?.isActive || !this.isAdminRole(user.role)) {
      await this.recordRateLimitFailure(keys);
      throw new UnauthorizedException('Email o PIN inválidos');
    }
    await this.clearRateLimit(keys);
    return this.withSession(user, 'admin-quick', context);
  }

  private isAdminRole(role: UserRole) {
    return role === UserRole.ADMIN || role === UserRole.SUPERADMIN || role === UserRole.STAFF;
  }

  async passwordStatus(userId: string): Promise<{ hasPassword: boolean }> {
    const identity = await this.prisma.authIdentity.findFirst({
      where: { userId, provider: AuthProvider.PASSWORD },
      select: { passwordHash: true },
    });
    return { hasPassword: Boolean(identity?.passwordHash) };
  }

  async resetPassword(dto: ResetPasswordDto, context?: SessionContext): Promise<AuthResult> {
    const email = this.normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user?.isActive || this.isAdminRole(user.role))
      throw new UnauthorizedException('El código es inválido o expiró');
    const verified = await this.verifyLoginCode({ email, code: dto.code }, context);
    const passwordHash = await hash(dto.newPassword, 12);
    await this.prisma.authIdentity.upsert({
      where: {
        provider_providerAccountId: { provider: AuthProvider.PASSWORD, providerAccountId: email },
      },
      create: {
        userId: user.id,
        provider: AuthProvider.PASSWORD,
        providerAccountId: email,
        providerEmail: email,
        passwordHash,
      },
      update: { passwordHash },
    });
    await this.revokeAllSessions(user.id);
    void verified;
    return this.withSession(user, 'password-reset', context);
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    context?: SessionContext,
  ): Promise<AuthResult> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) throw new UnauthorizedException('Sesión inválida o expirada');

    const identity = await this.prisma.authIdentity.findFirst({
      where: { userId, provider: AuthProvider.PASSWORD },
    });
    const email = this.normalizeEmail(user.email);
    const rateLimitKeys = this.rateLimitKeys('password-change', email, context?.ipAddress);
    await this.assertRateLimit(
      rateLimitKeys,
      this.config.get<number>('auth.loginMaxAttempts') ?? 5,
    );

    if (identity?.passwordHash) {
      if (!dto.currentPassword || !(await compare(dto.currentPassword, identity.passwordHash))) {
        await this.recordRateLimitFailure(rateLimitKeys);
        throw new UnauthorizedException('La contraseña actual es incorrecta');
      }
      if (dto.currentPassword === dto.newPassword)
        throw new BadRequestException('La nueva contraseña debe ser diferente');
    }

    await this.clearRateLimit(rateLimitKeys);
    const passwordHash = await hash(dto.newPassword, 12);
    if (identity) {
      await this.prisma.authIdentity.update({
        where: { id: identity.id },
        data: { passwordHash, providerAccountId: email, providerEmail: email },
      });
    } else {
      await this.prisma.authIdentity.create({
        data: {
          userId,
          provider: AuthProvider.PASSWORD,
          providerAccountId: email,
          providerEmail: email,
          passwordHash,
        },
      });
    }

    await this.revokeAllSessions(userId);
    return this.withSession(
      user,
      this.isAdminRole(user.role) ? 'admin-mfa' : 'password-change',
      context,
    );
  }

  async requestLoginCode(
    dto: EmailCodeRequestDto,
    ipAddress?: string,
  ): Promise<{ message: string; devCode?: string; delivery: 'resend' | 'development' }> {
    const email = this.normalizeEmail(dto.email);
    const keys = this.rateLimitKeys('code-request', email, ipAddress);
    const maxAttempts = this.config.get<number>('auth.loginMaxAttempts') ?? 5;
    await this.assertRateLimit(keys, maxAttempts);
    await this.recordRateLimitFailure(keys);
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

  async verifyLoginCode(dto: EmailCodeVerifyDto, context?: SessionContext): Promise<AuthResult> {
    const email = this.normalizeEmail(dto.email);
    const keys = this.rateLimitKeys('code-verify', email, context?.ipAddress);
    await this.assertRateLimit(keys, this.config.get<number>('auth.codeMaxAttempts') ?? 5);
    const latestCode = await this.prisma.loginCode.findFirst({
      where: {
        email,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        attempts: { lt: this.config.get<number>('auth.codeMaxAttempts') ?? 5 },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!latestCode || !this.constantTimeEquals(latestCode.codeHash, this.digest(dto.code))) {
      await this.recordRateLimitFailure(keys);
      if (latestCode)
        await this.prisma.loginCode.update({
          where: { id: latestCode.id },
          data: { attempts: { increment: 1 } },
        });
      throw new UnauthorizedException('El código es inválido o expiró');
    }

    let user = await this.prisma.user.findUnique({ where: { email } });
    if (user && this.isAdminRole(user.role))
      throw new UnauthorizedException('Usá contraseña y segundo factor para ingresar.');
    if (!user && !dto.acceptedLegalDocuments)
      throw new BadRequestException(
        'Debés aceptar los Términos de uso y la Política de privacidad para crear una cuenta.',
      );

    const consumed = await this.prisma.loginCode.updateMany({
      where: {
        id: latestCode.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        attempts: { lt: this.config.get<number>('auth.codeMaxAttempts') ?? 5 },
      },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) throw new UnauthorizedException('El código es inválido o expiró');
    if (!user) {
      const username = await this.uniqueUsername(email.split('@')[0], email);
      user = await this.prisma.$transaction(
        async (transaction) => {
          const accountCount = await transaction.user.count({
            where: { role: { in: [UserRole.BUYER, UserRole.PRODUCER] } },
          });
          if (accountCount >= BETA_ACCOUNT_LIMIT) {
            throw new BadRequestException(
              'La beta está llena. Alcanzamos el límite de 500 cuentas.',
            );
          }
          const waitlistEntry = await transaction.launchWaitlistEntry.findUnique({
            where: { email },
            select: { role: true },
          });
          const role =
            waitlistEntry?.role === LaunchWaitlistRole.PRODUCER
              ? UserRole.PRODUCER
              : UserRole.BUYER;
          const created = await transaction.user.create({
            data: {
              email,
              username,
              displayName: email.split('@')[0],
              countryCode: (dto.countryCode ?? context?.countryCode)?.toUpperCase(),
              role,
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
          if (role === UserRole.PRODUCER) {
            const startedAt = new Date();
            const freeAccessEndsAt = addCalendarMonths(startedAt, 6);
            const freeAccessBeatLimit = (
              await transaction.producerSubscriptionSettings.upsert({
                where: { id: 1 },
                update: {},
                create: { id: 1, freeAccessBeatLimit: 20 },
                select: { freeAccessBeatLimit: true },
              })
            ).freeAccessBeatLimit;
            await transaction.producerSubscription.create({
              data: {
                userId: created.id,
                status: ProducerSubscriptionStatus.ACTIVE,
                plan: ProducerPlan.MONTHLY,
                trialStartedAt: startedAt,
                trialEndsAt: startedAt,
                freeAccessEndsAt,
                freeAccessBeatLimit,
                currentPeriodStartedAt: startedAt,
                currentPeriodEndsAt: freeAccessEndsAt,
                monthlyPriceCents: PRODUCER_PLAN_PRICES[ProducerPlan.MONTHLY],
                currency: 'ARS',
                lastPaymentStatus: 'free_waitlist',
                lastPaymentAt: startedAt,
                lastPaymentRaw: { source: 'launch_waitlist' },
              },
            });
          }
          await transaction.legalConsent.createMany({
            data: [
              {
                userId: created.id,
                document: LegalDocumentType.TERMS,
                version: LEGAL_DOCUMENT_VERSIONS.terms,
                ipAddress: context?.ipAddress,
                userAgent: context?.userAgent,
              },
              {
                userId: created.id,
                document: LegalDocumentType.PRIVACY,
                version: LEGAL_DOCUMENT_VERSIONS.privacy,
                ipAddress: context?.ipAddress,
                userAgent: context?.userAgent,
              },
            ],
          });
          return created;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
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
    await this.clearRateLimit(keys);
    return this.withSession(user, 'email-code-login', context);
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

  async verifyEmailVerification(
    userId: string,
    dto: EmailVerificationDto,
    context?: SessionContext,
  ): Promise<AuthResult> {
    const latestCode = await this.prisma.emailVerificationCode.findFirst({
      where: {
        userId,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        attempts: { lt: this.config.get<number>('auth.codeMaxAttempts') ?? 5 },
      },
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
    return this.withSession(
      user,
      this.isAdminRole(user.role) ? 'admin-mfa' : 'email-verification',
      context,
    );
  }

  async createGoogleAuthorization(): Promise<{ url: string; state: string }> {
    const clientId = this.config.get<string>('google.clientId');
    const redirectUri = this.config.getOrThrow<string>('google.redirectUri');
    if (!clientId) throw new BadRequestException('Google OAuth todavía no está configurado');
    await this.prisma.googleOAuthState.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    await this.prisma.googleOAuthState.create({
      data: {
        state,
        codeVerifier,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    }).toString();
    return { url: url.toString(), state };
  }

  async consumeGoogleAuthorizationState(
    state: string,
    cookieState: string | undefined,
  ): Promise<string> {
    if (!cookieState || !this.constantTimeEquals(state, cookieState))
      throw new UnauthorizedException('La autorización de Google no es válida.');
    const oauthState = await this.prisma.googleOAuthState.findUnique({ where: { state } });
    if (!oauthState || oauthState.consumedAt || oauthState.expiresAt <= new Date())
      throw new UnauthorizedException('La autorización de Google expiró o no es válida.');
    const consumed = await this.prisma.googleOAuthState.updateMany({
      where: { id: oauthState.id, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1)
      throw new UnauthorizedException('La autorización de Google ya fue utilizada.');
    return oauthState.codeVerifier;
  }

  async loginWithGoogle(
    code: string,
    codeVerifier: string,
    context?: SessionContext,
  ): Promise<AuthResult> {
    const clientId = this.config.get<string>('google.clientId');
    const clientSecret = this.config.get<string>('google.clientSecret');
    const redirectUri = this.config.getOrThrow<string>('google.redirectUri');
    if (!clientId || !clientSecret)
      throw new BadRequestException('Google OAuth todavía no está configurado');

    const client = new OAuth2Client(clientId, clientSecret, redirectUri);
    const { tokens } = await client.getToken({ code, codeVerifier });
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
            countryCode: context?.countryCode,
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
    if (this.isAdminRole(identity.user.role))
      throw new UnauthorizedException('Usá contraseña y segundo factor para ingresar.');
    return this.withSession(identity.user, 'google-login', context);
  }

  async userFromToken(token: string): Promise<PublicUser> {
    try {
      const payload = jwt.verify(token, this.jwtSecret()) as jwt.JwtPayload;
      if (!payload.sub || !payload.jti) throw new Error('Missing session claims');
      const session = await this.prisma.authSession.findUnique({
        where: { id: payload.jti },
        include: { user: { select: sessionUserSelect } },
      });
      if (
        !session ||
        session.userId !== payload.sub ||
        session.revokedAt ||
        session.expiresAt <= new Date()
      )
        throw new Error('Revoked session');
      const user = session.user;
      if (!user || !user.isActive) throw new Error('Inactive user');
      if (
        this.isAdminRole(user.role) &&
        payload.reason !== 'admin-mfa' &&
        !(
          payload.reason === 'admin-quick' &&
          this.config.get<string>('app.nodeEnv') === 'development'
        )
      )
        throw new Error('Second factor required');
      return this.sessionUser(user);
    } catch {
      throw new UnauthorizedException('Sesión inválida o expirada');
    }
  }

  async logout(token: string): Promise<void> {
    const payload = jwt.decode(token) as jwt.JwtPayload | null;
    if (!payload?.jti) return;
    await this.prisma.authSession.updateMany({
      where: { id: payload.jti, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllSessions(userId: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async withSession(
    user: User,
    reason: string,
    context?: SessionContext,
  ): Promise<AuthResult> {
    if (user.emailVerifiedAt && user.isActive) await claimVerifiedPurchases(this.prisma, user.id);
    const ttlSeconds = this.config.get<number>('auth.sessionTtlSeconds') ?? 604800;
    const sessionId = randomUUID();
    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        userId: user.id,
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
        ipAddress: context?.ipAddress?.slice(0, 64),
        userAgent: context?.userAgent?.slice(0, 512),
      },
    });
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
        jwtid: sessionId,
        expiresIn: ttlSeconds,
      },
    );
    return { user: await this.publicUser(user), token };
  }

  private sessionUser(user: SessionUserRecord): PublicUser {
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      storeName: user.storeName,
      bio: user.bio,
      role: user.role,
      emailVerified: Boolean(user.emailVerifiedAt),
      avatarUrl: null,
      musicPreferences: user.musicPreferences,
      surpriseMe: user.surpriseMe,
    };
  }

  async profileForSession(user: PublicUser): Promise<PublicUser> {
    const profile = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { avatarAsset: true },
    });
    const avatar =
      profile.avatarAsset?.status === 'READY'
        ? await this.files.withUrl(profile.avatarAsset)
        : null;
    return { ...this.sessionUser(profile), avatarUrl: avatar?.imageUrl ?? null };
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

  private isPrismaErrorCode(error: unknown, code: string): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
  }

  private prismaUniqueConstraintFields(error: unknown): string[] {
    if (!this.isPrismaErrorCode(error, 'P2002')) return [];
    const target = (error as Prisma.PrismaClientKnownRequestError).meta?.target;
    if (Array.isArray(target)) return target.map(String);
    return typeof target === 'string' ? [target] : [];
  }

  private normalizeMusicPreferences(preferences: string[]) {
    return [...new Set(preferences.map((preference) => preference.trim()).filter(Boolean))].slice(
      0,
      12,
    );
  }

  private digest(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private constantTimeEquals(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private rateLimitKeys(scope: string, email: string, ipAddress?: string): string[] {
    const normalizedIp = (ipAddress || 'unknown').trim().slice(0, 120);
    return [`auth:${scope}:email:${email}`, `auth:${scope}:ip:${normalizedIp}`];
  }

  private async assertRateLimit(keys: string[], maxAttempts: number): Promise<void> {
    const windowMs = (this.config.get<number>('auth.loginWindowSeconds') ?? 900) * 1000;
    const now = Date.now();
    const buckets = await this.prisma.authRateLimit.findMany({ where: { key: { in: keys } } });
    if (
      buckets.some((bucket) => {
        const isCurrent = now - bucket.windowStartedAt.getTime() < windowMs;
        return isCurrent && bucket.attempts >= maxAttempts;
      })
    ) {
      throw new HttpException(
        'Demasiados intentos. Probá nuevamente más tarde.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordRateLimitFailure(keys: string[]): Promise<void> {
    const windowMs = (this.config.get<number>('auth.loginWindowSeconds') ?? 900) * 1000;
    const now = new Date();
    for (const key of keys) {
      const bucket = await this.prisma.authRateLimit.findUnique({ where: { key } });
      if (!bucket || now.getTime() - bucket.windowStartedAt.getTime() >= windowMs) {
        await this.prisma.authRateLimit.upsert({
          where: { key },
          create: { key, windowStartedAt: now, attempts: 1 },
          update: { windowStartedAt: now, attempts: 1 },
        });
      } else {
        await this.prisma.authRateLimit.update({
          where: { key },
          data: { attempts: { increment: 1 } },
        });
      }
    }
  }

  private async clearRateLimit(keys: string[]): Promise<void> {
    await this.prisma.authRateLimit.deleteMany({ where: { key: { in: keys } } });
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
        html: `<div style="margin:0;background:#f4f6ee;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#171b11"><div style="max-width:560px;margin:0 auto;overflow:hidden;border:1px solid #e1e6d3;border-radius:16px;background:#fff"><div style="padding:22px 28px;background:#0b0d0b;color:#fff;font-size:20px;font-weight:700">Mundo Sonoro</div><div style="padding:32px 28px"><p style="margin:0 0 8px;color:#626a57">Hola ${safeName},</p><h1 style="margin:0 0 16px;font-size:24px">Tu descarga gratuita está lista</h1><p style="margin:0 0 24px;line-height:1.6">Descargá <strong>${safeTitle}</strong> desde el siguiente botón:</p><a href="${safeUrl}" style="display:inline-block;border-radius:999px;background:#d8fa6d;padding:14px 24px;color:#0b0d0b;font-weight:700;text-decoration:none">Descargar beat</a></div><div style="padding:18px 28px;border-top:1px solid #e1e6d3;background:#f5f7ef;color:#737969;font-size:12px">Este es un email automático de Mundo Sonoro.</div></div></div>`,
      }),
    });
    if (!response.ok) {
      this.logger.warn(`Resend no pudo enviar la descarga gratuita: ${response.status}`);
      return 'development';
    }
    return 'resend';
  }

  async sendFreeAccessGrantedEmail(
    email: string,
    recipientName: string,
    months: number,
    freeAccessEndsAt: Date,
  ): Promise<void> {
    try {
      await this.sendEmail(email, '', () =>
        createFreeAccessGrantedEmail(recipientName, months, freeAccessEndsAt),
      );
    } catch (error) {
      this.logger.error(
        'No se pudo enviar el email de acceso gratis al productor.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async sendOfferNotificationEmail(
    email: string,
    recipientName: string,
    beatTitle: string,
    message: string,
    offerUrl: string,
    subject: string,
  ): Promise<void> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey) {
      this.logger.warn('No se envió el email de oferta porque Resend no está configurado.');
      return;
    }
    const safeName = this.escapeHtml(recipientName);
    const safeTitle = this.escapeHtml(beatTitle);
    const safeMessage = this.escapeHtml(message);
    const safeUrl = this.escapeHtml(offerUrl);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: this.config.getOrThrow<string>('email.from'),
          to: [email],
          subject,
          text: `Hola ${recipientName},\n\n${message}\n\nBeat: ${beatTitle}\n\nVer la oferta: ${offerUrl}`,
          html: `<div style="margin:0;background:#f4f6ee;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#171b11"><div style="max-width:560px;margin:0 auto;overflow:hidden;border:1px solid #e1e6d3;border-radius:16px;background:#fff"><div style="padding:22px 28px;background:#0b0d0b;color:#fff;font-size:20px;font-weight:700">Mundo Sonoro</div><div style="padding:32px 28px"><p style="margin:0 0 8px;color:#626a57">Hola ${safeName},</p><h1 style="margin:0 0 16px;font-size:24px">${safeTitle}</h1><p style="margin:0 0 24px;line-height:1.6">${safeMessage}</p><a href="${safeUrl}" style="display:inline-block;border-radius:999px;background:#d8fa6d;padding:14px 24px;color:#0b0d0b;font-weight:700;text-decoration:none">Ver oferta</a></div></div></div>`,
        }),
      });
      if (!response.ok) this.logger.warn(`Resend rechazó un email de oferta: ${response.status}`);
    } catch (error) {
      this.logger.error(
        'No se pudo enviar un email de oferta.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async sendProducerInactivityEmail(
    email: string,
    recipientName: string,
    daysLeft: number,
  ): Promise<void> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey) return;
    const safeName = this.escapeHtml(recipientName);
    const message = `Hola ${recipientName}, han pasado 20 días desde tu último beat publicado. Publicá un beat dentro de ${daysLeft} días para conservar tu acceso gratuito.`;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: this.config.getOrThrow<string>('email.from'),
          to: [email],
          subject: 'Publicá un beat para conservar tu acceso gratuito',
          text: message,
          html: `<div style="font-family:Arial,sans-serif;color:#171b11"><p>Hola ${safeName},</p><p>Han pasado 20 días desde tu último beat publicado. Publicá un beat dentro de ${daysLeft} días para conservar tu acceso gratuito.</p><p>Si no publicás antes del día 30, tu acceso gratuito finalizará y necesitarás activar un plan.</p></div>`,
        }),
      });
      if (!response.ok)
        this.logger.warn(`Resend rechazó recordatorio de inactividad: ${response.status}`);
    } catch (error) {
      this.logger.error(
        'No se pudo enviar el recordatorio de inactividad.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async sendProducerBeatLimitApproachingEmail(
    email: string,
    recipientName: string,
    beatCount: number,
    beatLimit: number,
  ): Promise<void> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey)
      throw new ServiceUnavailableException('El proveedor de email no está configurado.');
    const safeName = this.escapeHtml(recipientName);
    const remaining = Math.max(beatLimit - beatCount, 0);
    const message = `Publicaste ${beatCount} de ${beatLimit} beats disponibles. Te quedan ${remaining}. Activá un plan para seguir publicando sin límite.`;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: this.config.getOrThrow<string>('email.from'),
        to: [email],
        subject: 'Estás cerca del límite de beats gratuitos',
        text: `Hola ${recipientName},\n\n${message}\n\nActivá tu plan en ${this.config.getOrThrow<string>('app.publicSiteUrl')}/subscribe`,
        html: `<div style="font-family:Arial,sans-serif;color:#171b11"><p>Hola ${safeName},</p><p>${message}</p><p>Activá un plan para seguir publicando sin límite.</p><a href="${this.config.getOrThrow<string>('app.publicSiteUrl')}/subscribe">Activar mi plan</a></div>`,
      }),
    });
    if (!response.ok) {
      const details = await response.text();
      this.logger.error(
        `Resend rechazó el aviso de límite de beats: ${response.status} ${details}`,
      );
      throw new ServiceUnavailableException('No se pudo enviar el aviso por email.');
    }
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
