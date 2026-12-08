import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { PrismaService } from '../../prisma/prisma.service';
import type { Env } from '../../config/env';
import type { MeResponseDto } from '../users/dto/me-response.dto';
import { UserMapper } from '../users/user.mapper';
import { MailService } from '../mail/mail.service';
import { trialSubscription } from '../billing/trial';
import type { RegisterDto } from './dto/register.dto';
import type { LoginDto } from './dto/login.dto';
import type { ForgotPasswordDto } from './dto/forgot-password.dto';
import type { ResetPasswordDto } from './dto/reset-password.dto';
import { PasswordService } from './password.service';
import type { IssuedTokens, SessionContext } from './token.service';
import { TokenService } from './token.service';
import { userLocale } from '../../common/i18n/locale';

export interface AuthenticatedResult {
  user: MeResponseDto;
  tokens: IssuedTokens;
}

const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hora

@Injectable()
export class AuthService {
  private readonly webUrl: string;
  private readonly trialDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly userMapper: UserMapper,
    private readonly mail: MailService,
    config: ConfigService<Env, true>,
  ) {
    this.webUrl = config.get('WEB_URL', { infer: true }).replace(/\/+$/, '');
    this.trialDays = config.get('BILLING_TRIAL_DAYS', { infer: true });
  }

  async register(dto: RegisterDto, ctx: SessionContext): Promise<AuthenticatedResult> {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      throw new AppException({
        code: ErrorCode.EMAIL_ALREADY_REGISTERED,
        message: 'Esse email já tem conta. Entre ou recupere a senha.',
        status: HttpStatus.CONFLICT,
      });
    }

    const passwordHash = await this.passwords.hash(dto.password);

    // Conta nova ja entra no teste gratis (mesma escrita do usuario: um nao existe sem o outro).
    const { subscription, ...user } = await this.prisma.user.create({
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        email: dto.email,
        passwordHash,
        subscription: { create: trialSubscription(new Date(), this.trialDays) },
      },
      include: { subscription: true },
    });

    const tokens = await this.tokens.issueFor(user.id, user.email, ctx);

    return {
      user: this.userMapper.toMeResponse(user, subscription),
      tokens,
    };
  }

  async login(dto: LoginDto, ctx: SessionContext): Promise<AuthenticatedResult> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user) {
      await this.passwords.verifyAgainstNothing(dto.password);
      throw this.invalidCredentials();
    }

    const ok = await this.passwords.verify(user.passwordHash, dto.password);
    if (!ok) {
      throw this.invalidCredentials();
    }

    const tokens = await this.tokens.issueFor(user.id, user.email, ctx, {
      persistent: dto.rememberMe ?? true,
    });
    const subscription = await this.prisma.subscription.findUnique({ where: { userId: user.id } });

    return {
      user: this.userMapper.toMeResponse(user, subscription),
      tokens,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    await this.tokens.revokeByRefresh(refreshToken);
  }

  async refresh(refreshToken: string | undefined, ctx: SessionContext): Promise<IssuedTokens> {
    if (!refreshToken) {
      throw this.invalidSession();
    }
    const result = await this.tokens.rotateRefresh(refreshToken, ctx);
    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      refreshExpiresAt: result.refreshExpiresAt,
      persistent: result.persistent,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto, acceptLanguage?: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user) {
      return; // Resposta uniforme, exista ou nao.
    }

    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashResetToken(rawToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

    await this.prisma.passwordReset.create({
      data: { userId: user.id, tokenHash, expiresAt },
    });

    const resetUrl = `${this.webUrl}/redefinir-senha?token=${rawToken}`;
    await this.mail.enqueuePasswordReset({
      to: user.email,
      resetUrl,
      locale: userLocale(user.language, acceptLanguage),
    });
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const tokenHash = this.hashResetToken(dto.token);
    const reset = await this.prisma.passwordReset.findUnique({ where: { tokenHash } });

    if (!reset || reset.usedAt || reset.expiresAt.getTime() <= Date.now()) {
      throw this.invalidResetToken();
    }

    const newHash = await this.passwords.hash(dto.password);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      // Uso unico mesmo com dois pedidos ao mesmo tempo: so um consegue marcar o token.
      const claimed = await tx.passwordReset.updateMany({
        where: { id: reset.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count === 0) {
        throw this.invalidResetToken();
      }
      await tx.user.update({
        where: { id: reset.userId },
        data: { passwordHash: newHash, passwordChangedAt: now },
      });
      await tx.authSession.updateMany({
        where: { userId: reset.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  }

  private invalidResetToken(): AppException {
    return new AppException({
      code: ErrorCode.INVALID_RESET_TOKEN,
      message: 'Este link expirou ou já foi usado. Peça um novo.',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  private hashResetToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  private invalidCredentials(): AppException {
    return new AppException({
      code: ErrorCode.INVALID_CREDENTIALS,
      message: 'Email ou senha não conferem.',
      status: HttpStatus.UNAUTHORIZED,
    });
  }

  private invalidSession(): AppException {
    return new AppException({
      code: ErrorCode.SESSION_INVALID,
      message: 'Sessão inválida ou expirada. Entre de novo.',
      status: HttpStatus.UNAUTHORIZED,
    });
  }
}
