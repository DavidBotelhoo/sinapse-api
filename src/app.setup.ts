import cookieParser from 'cookie-parser';
import { RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Env } from './config/env';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { createValidationPipe } from './common/validation/validation-pipe.factory';
import { AVATAR_FILES_PATH } from './modules/users/avatar-files.controller';
import { CARD_IMAGE_FILES_PATH } from './modules/card-images/card-image.keys';

// Configuração HTTP do app, a mesma no main.ts e nos testes e2e que a usam.
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // Atrás de proxy (load balancer, CDN), o IP do cliente vem no X-Forwarded-For. Sem isso,
  // todo mundo teria o IP do proxy e dividiria os limites de requisição. 0 = desligado.
  const trustProxy = config.get('TRUST_PROXY', { infer: true });
  if (trustProxy > 0) {
    app.set('trust proxy', trustProxy);
  }

  // As fotos de perfil e as imagens dos cards ficam em /uploads/avatars e /uploads/cards, fora
  // do /v1 (são as URLs devolvidas ao front). As rotas leem do storage (disco ou bucket); os
  // arquivos importados não têm rota e ficam fora do ar.
  app.setGlobalPrefix('v1', {
    exclude: [
      { path: `${AVATAR_FILES_PATH}/:file`, method: RequestMethod.GET },
      { path: `${CARD_IMAGE_FILES_PATH}/:file`, method: RequestMethod.GET },
    ],
  });
  // Criar deck manda todos os cards de uma vez (os de um PDF grande passam fácil dos 100 kB
  // padrão). 5 MB cobre os 3000 cards que POST /decks aceita, com textos de tamanho normal.
  app.useBodyParser('json', { limit: '5mb' });
  app.use(cookieParser());

  app.enableCors({
    origin: config.get('WEB_URL', { infer: true }),
    credentials: true,
  });

  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
}
