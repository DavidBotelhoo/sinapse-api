import { Controller, Get, HttpStatus, Param, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../common/auth/public.decorator';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { ACCESS_COOKIE } from '../auth/cookies.util';
import { TokenService } from '../auth/token.service';
import { StorageObjectNotFoundError, StorageService } from '../storage/storage.service';
import { AVATAR_THUMB_SIZE } from './public-owner';

// Caminho fora do prefixo /v1 (ver app.setup.ts): e a URL que vai no avatarUrl.
export const AVATAR_FILES_PATH = 'uploads/avatars';

// So nome de arquivo simples: sem barra nem "..", entao nunca sai da pasta avatars/.
const AVATAR_FILE = /^[A-Za-z0-9_-]+\.(webp|png|jpe?g)$/i;

const THUMB_SUFFIX = `-${AVATAR_THUMB_SIZE}`;

const CONTENT_TYPES: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

const notFound = (): AppException =>
  new AppException({
    code: ErrorCode.NOT_FOUND,
    message: 'Recurso não encontrado.',
    status: HttpStatus.NOT_FOUND,
  });

// Fotos de perfil, lidas do storage (disco ou bucket privado). Os arquivos importados nao tem
// rota: ficam fora do ar.
//
// A miniatura (<userId>-64.webp) e publica: e a que aparece para os outros na Comunidade.
// Qualquer outro arquivo (a foto grande, <userId>.webp) so a dona baixa, pelo cookie de sessao
// que a <img> do web manda (cookie do dominio pai). Para os outros e para quem nao esta logado,
// 404, como recurso privado de outro usuario (docs/produto.md, "Privacidade na Comunidade").
//
// Sem limite de requisicoes: uma tela da Comunidade carrega varias fotos de uma vez, e elas
// nao podem gastar o limite das chamadas da API.
@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller(AVATAR_FILES_PATH)
export class AvatarFilesController {
  constructor(
    private readonly storage: StorageService,
    private readonly tokens: TokenService,
  ) {}

  @Get(':file')
  async get(@Param('file') file: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const dot = file.lastIndexOf('.');
    const contentType = CONTENT_TYPES[file.slice(dot + 1).toLowerCase()];
    if (!AVATAR_FILE.test(file) || !contentType) throw notFound();

    const name = file.slice(0, dot);
    const isThumb = name.endsWith(THUMB_SUFFIX);
    if (!isThumb && name !== (await this.sessionUserId(req))) throw notFound();

    let body: Buffer;
    try {
      body = await this.storage.getObject(`avatars/${file}`);
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) throw notFound();
      throw err;
    }

    // A chave da foto nao muda quando a pessoa troca de foto: o navegador sempre confere
    // (ETag do Express responde 304 se nao mudou), como o servidor de estaticos fazia. A grande
    // e "private": nenhum cache compartilhado guarda, e cada conferencia passa pela sessao acima.
    res.set({
      'Content-Type': contentType,
      'Cache-Control': isThumb ? 'public, max-age=0' : 'private, no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(body);
  }

  // Sessao vencida ou invalida conta como sem login.
  private async sessionUserId(req: Request): Promise<string | null> {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const token = cookies[ACCESS_COOKIE];
    if (!token) return null;
    try {
      return (await this.tokens.verifyAccess(token)).sub;
    } catch {
      return null;
    }
  }
}
