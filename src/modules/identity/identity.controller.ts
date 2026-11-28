import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { EmailCodeRequestDto, EmailCodeVerifyDto } from './dto/email-code.dto';
import { EmailVerificationDto } from './dto/email-verification.dto';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { PasswordLoginDto } from './dto/password-login.dto';
import { RegisterDto } from './dto/register.dto';
import { IdentityService } from './identity.service';

@ApiTags('identity')
@Controller('auth')
export class IdentityController {
  constructor(
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('register')
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) response: Response) {
    const result = await this.identity.register(dto);
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public()
  @Post('login/password')
  @HttpCode(HttpStatus.OK)
  async loginWithPassword(
    @Body() dto: PasswordLoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.loginWithPassword(dto);
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public()
  @Post('login/code/request')
  @HttpCode(HttpStatus.OK)
  requestLoginCode(@Body() dto: EmailCodeRequestDto) {
    return this.identity.requestLoginCode(dto);
  }

  @Public()
  @Post('login/code/verify')
  @HttpCode(HttpStatus.OK)
  async verifyLoginCode(
    @Body() dto: EmailCodeVerifyDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.identity.verifyLoginCode(dto);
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
    const result = await this.identity.verifyEmailVerification(request.user!.id, dto);
    this.setSessionCookie(response, result.token);
    return { user: result.user };
  }

  @Public()
  @Get('google')
  loginWithGoogle(@Res() response: Response) {
    response.redirect(this.identity.getGoogleAuthorizationUrl());
  }

  @Public()
  @Get('google/callback')
  async googleCallback(@Query('code') code: string | undefined, @Res() response: Response) {
    if (!code)
      return response.redirect(
        `${this.config.getOrThrow<string>('auth.successRedirect')}?auth_error=google_code_missing`,
      );
    try {
      const result = await this.identity.loginWithGoogle(code);
      this.setSessionCookie(response, result.token);
      return response.redirect(this.config.getOrThrow<string>('auth.successRedirect'));
    } catch {
      return response.redirect(
        `${this.config.getOrThrow<string>('auth.successRedirect')}?auth_error=google_login_failed`,
      );
    }
  }

  @Get('me')
  async me(@Req() request: Request) {
    const token = request.cookies?.[this.cookieName()];
    return { user: await this.identity.userFromToken(token ?? '') };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Res({ passthrough: true }) response: Response) {
    response.clearCookie(this.cookieName(), {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isProduction(),
      path: '/',
    });
  }

  private setSessionCookie(response: Response, token: string): void {
    response.cookie(this.cookieName(), token, {
      httpOnly: true,
      secure: this.isProduction(),
      sameSite: 'lax',
      maxAge: (this.config.get<number>('auth.sessionTtlSeconds') ?? 604800) * 1000,
      path: '/',
    });
  }

  private cookieName(): string {
    return this.config.getOrThrow<string>('auth.sessionCookieName');
  }

  private isProduction(): boolean {
    return this.config.get<string>('app.nodeEnv') === 'production';
  }
}
