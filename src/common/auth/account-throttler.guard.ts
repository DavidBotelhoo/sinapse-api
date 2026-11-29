import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { TokenService } from '../../modules/auth/token.service';
import { IS_PUBLIC_KEY } from './public.decorator';

const ACCESS_COOKIE = 'sn_access';

// Limite de requisicoes por CONTA para quem esta logado e por IP para o resto.
//
// Paginas montadas no servidor do web (Server Components) chamam a API com o IP do servidor,
// nao o do navegador. Contando por IP, todo mundo cujas paginas passam pelo mesmo servidor
// dividiria o limite (um "Muitas requisicoes" sem ter feito nada). Com a sessao valida, cada
// conta tem o seu.
//
// Rotas publicas (login, cadastro, senha, refresh) continuam por IP mesmo com sessao: ali o
// limite protege contra tentativa de senha, e contar por conta deixaria quem tem varias contas
// multiplicar as tentativas. Sessao invalida ou vencida tambem cai no IP.
@Injectable()
export class AccountThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    private readonly tokens: TokenService,
  ) {
    super(options, storage, reflector);
  }

  protected override async getTracker(
    req: Record<string, unknown>,
    context?: ExecutionContext,
  ): Promise<string> {
    if (context && !this.isPublic(context)) {
      const userId = await this.userIdFromSession(req);
      if (userId) return `user:${userId}`;
    }
    return `ip:${await super.getTracker(req)}`;
  }

  private isPublic(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }

  private async userIdFromSession(req: Record<string, unknown>): Promise<string | null> {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const token = cookies[ACCESS_COOKIE];
    if (!token) return null;
    try {
      const payload = await this.tokens.verifyAccess(token);
      return payload.sub;
    } catch {
      return null;
    }
  }
}
