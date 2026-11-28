import type { IncomingMessage } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { Options as PinoHttpOptions } from 'pino-http';

export function buildLoggerOptions(nodeEnv: string): Params {
  const isDev = nodeEnv !== 'production';

  const pinoOptions: PinoHttpOptions = {
    level: isDev ? 'debug' : 'info',
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'password',
        'passwordHash',
      ],
      remove: true,
    },
    // clientIp: o IP que a API usa nos limites de requisicao (depende do TRUST_PROXY). Serve
    // para conferir o TRUST_PROXY no deploy e investigar abuso; remoteAddress e o do proxy.
    customProps: (req) => ({
      app: 'sinapse-api',
      clientIp: (req as IncomingMessage & { ip?: string }).ip,
    }),
  };

  if (isDev) {
    pinoOptions.transport = {
      target: 'pino-pretty',
      options: {
        singleLine: true,
        translateTime: 'SYS:HH:MM:ss.l',
        ignore: 'pid,hostname,req.headers,res.headers',
      },
    };
  }

  return { pinoHttp: pinoOptions };
}
