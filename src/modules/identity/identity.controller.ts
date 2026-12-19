import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isISO31661Alpha2 } from 'class-validator';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { EmailCodeRequestDto, EmailCodeVerifyDto } from './dto/email-code.dto';
import { EmailVerificationDto } from './dto/email-verification.dto';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { ChangePasswordDto } from './dto/change-password.dto';
import { PasswordLoginDto } from './dto/password-login.dto';
import { RegisterDto } from './dto/register.dto';
import { IdentityService, type SessionContext } from './identity.service';
import { AdminMfaDto } from './dto/admin-mfa.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { QuickAdminLoginDto } from './dto/quick-admin-login.dto';

@ApiTags('identity')
@Controller('auth')
export class IdentityController {
  constructor(
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Public({ session: false })
  @Get('location')
  getLocationSuggestion(@Req() request: Request) {
    return { countryCode: this.requestCountryCode(request) };
  }

  @Public({ session: false })
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.register(dto, this.sessionContext(request));
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public({ session: false })
  @Post('login/password')
  @HttpCode(HttpStatus.OK)
  async loginWithPassword(
    @Body() dto: PasswordLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.loginWithPassword(dto, this.sessionContext(request));
    if ('requiresMfa' in result) return result;
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public({ session: false })
  @Post('login/admin-mfa')
  @HttpCode(HttpStatus.OK)
  async verifyAdminMfa(
    @Body() dto: AdminMfaDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.verifyAdminMfa(dto, this.sessionContext(request));
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public({ session: false })
  @Post('login/admin-quick')
  @HttpCode(HttpStatus.OK)
  async quickAdminLogin(
    @Body() dto: QuickAdminLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.quickAdminLogin(dto, this.sessionContext(request));
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Get('password/status')
  passwordStatus(@Req() request: AuthenticatedRequest) {
    return this.identity.passwordStatus(request.user!.id);
  }

  @Public({ session: false })
  @Post('login/password/reset')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.resetPassword(dto, this.sessionContext(request));
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Post('password/change')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Req() request: AuthenticatedRequest,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.changePassword(
      request.user!.id,
      dto,
      this.sessionContext(request),
    );
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public({ session: false })
  @Post('login/code/request')
  @HttpCode(HttpStatus.OK)
  requestLoginCode(@Body() dto: EmailCodeRequestDto, @Req() request: Request) {
    return this.identity.requestLoginCode(dto, this.sessionContext(request).ipAddress);
  }

  @Public({ session: false })
  @Post('login/code/verify')
  @HttpCode(HttpStatus.OK)
  async verifyLoginCode(
    @Body() dto: EmailCodeVerifyDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.verifyLoginCode(dto, this.sessionContext(request));
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Post('email/verification/request')
  @HttpCode(HttpStatus.OK)
  requestEmailVerification(@Req() request: AuthenticatedRequest) {
    return this.identity.requestEmailVerification(request.user!.id);
  }

  @Post('email/verification/verify')
  @HttpCode(HttpStatus.OK)
  async verifyEmailVerification(
    @Req() request: AuthenticatedRequest,
    @Body() dto: EmailVerificationDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.verifyEmailVerification(
      request.user!.id,
      dto,
      this.sessionContext(request),
    );
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public({ session: false })
  @Get('google')
  async loginWithGoogle(@Res() response: Response) {
    const authorization = await this.identity.createGoogleAuthorization();
    response.cookie(this.googleStateCookieName(), authorization.state, {
      httpOnly: true,
      secure: this.isProduction(),
      sameSite: this.cookieSameSite(),
      maxAge: 10 * 60 * 1000,
      path: '/',
    });
    response.redirect(authorization.url);
  }

  @Public({ session: false })
  @Get('google/callback')
  async googleCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    if (!code || !state)
      return response.redirect(
        `${this.config.getOrThrow<string>('auth.successRedirect')}?auth_error=google_code_missing`,
      );
    try {
      const codeVerifier = await this.identity.consumeGoogleAuthorizationState(
        state,
        request.cookies?.[this.googleStateCookieName()],
      );
      const result = await this.identity.loginWithGoogle(
        code,
        codeVerifier,
        this.sessionContext(request),
      );
      this.setSessionCookie(response, result.token);
      this.clearGoogleStateCookie(response);
      return response.redirect(this.config.getOrThrow<string>('auth.successRedirect'));
    } catch {
      this.clearGoogleStateCookie(response);
      return response.redirect(
        `${this.config.getOrThrow<string>('auth.successRedirect')}?auth_error=google_login_failed`,
      );
    }
  }

  @Get('me')
  async me(@Req() request: AuthenticatedRequest) {
    return { user: await this.identity.profileForSession(request.user!) };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.identity.logout(request.cookies?.[this.cookieName()] ?? '');
    response.clearCookie(this.cookieName(), {
      httpOnly: true,
      sameSite: this.cookieSameSite(),
      secure: this.isProduction(),
      path: '/',
    });
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.identity.revokeAllSessions(request.user!.id);
    response.clearCookie(this.cookieName(), {
      httpOnly: true,
      sameSite: this.cookieSameSite(),
      secure: this.isProduction(),
      path: '/',
    });
  }

  private setSessionCookie(response: Response, token: string): void {
    response.cookie(this.cookieName(), token, {
      httpOnly: true,
      secure: this.isProduction(),
      sameSite: this.cookieSameSite(),
      maxAge: (this.config.get<number>('auth.sessionTtlSeconds') ?? 604800) * 1000,
      path: '/',
    });
  }

  private cookieName(): string {
    return this.config.getOrThrow<string>('auth.sessionCookieName');
  }

  private googleStateCookieName(): string {
    return `${this.cookieName()}_google_state`;
  }

  private clearGoogleStateCookie(response: Response): void {
    response.clearCookie(this.googleStateCookieName(), {
      httpOnly: true,
      sameSite: this.cookieSameSite(),
      secure: this.isProduction(),
      path: '/',
    });
  }

  private isProduction(): boolean {
    return (
      this.config.get<string>('app.nodeEnv') === 'production' ||
      this.config.get<boolean>('auth.cookieSecure') === true
    );
  }

  private cookieSameSite(): 'lax' | 'strict' | 'none' {
    const sameSite = this.config.get<string>('auth.cookieSameSite');
    return sameSite === 'strict' || sameSite === 'none' ? sameSite : 'lax';
  }

  private sessionContext(request: Request): SessionContext {
    return {
      ipAddress: request.ip,
      userAgent: request.get('user-agent') ?? undefined,
      countryCode: this.requestCountryCode(request) ?? undefined,
    };
  }

  private requestCountryCode(request: Request): string | null {
    return (
      [
        request.header('x-vercel-ip-country'),
        request.header('cf-ipcountry'),
        request.header('x-geo-country'),
        request.header('x-country-code'),
      ]
        .find((value) => Boolean(value && isISO31661Alpha2(value)))
        ?.toUpperCase() ?? null
    );
  }
}
