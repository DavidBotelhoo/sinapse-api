// Tipo do proprio BullMQ (quem usa a conexao), nao o do ioredis.
import type { RedisOptions } from 'bullmq';

// Opcoes de conexao do BullMQ (ioredis) a partir do REDIS_URL, no formato dos provedores:
//   redis://localhost:6379                       (docker compose)
//   rediss://default:<senha>@host.upstash.io:6379 (TLS, exigido pela Upstash e afins)
//   redis://:<senha>@host:6379/2                 (banco 2)
export function redisConnectionFromUrl(raw: string): RedisOptions {
  const url = new URL(raw);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error(`REDIS_URL precisa comecar com redis:// ou rediss:// (veio ${url.protocol}//)`);
  }

  const db = url.pathname.replace(/^\/+/, '');
  if (db && !/^\d+$/.test(db)) {
    throw new Error(`REDIS_URL: banco "${db}" invalido (use um numero, ex. /0)`);
  }

  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    // A senha vem codificada na URL (ex. %2F); o Redis espera o texto original.
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(db ? { db: Number(db) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: { servername: url.hostname } } : {}),
  };
}
