import { redisConnectionFromUrl } from './redis';

describe('redisConnectionFromUrl', () => {
  it('local (docker compose): host e porta, sem TLS nem senha', () => {
    expect(redisConnectionFromUrl('redis://localhost:6379')).toEqual({
      host: 'localhost',
      port: 6379,
    });
  });

  it('porta padrao 6379 quando a URL nao traz porta', () => {
    expect(redisConnectionFromUrl('redis://cache.interno').port).toBe(6379);
  });

  it('rediss:// (Upstash): liga o TLS com o nome do host', () => {
    expect(redisConnectionFromUrl('rediss://default:segredo@sinapse-123.upstash.io:6379')).toEqual({
      host: 'sinapse-123.upstash.io',
      port: 6379,
      username: 'default',
      password: 'segredo',
      tls: { servername: 'sinapse-123.upstash.io' },
    });
  });

  it('senha com caracteres codificados na URL chega decodificada', () => {
    const opts = redisConnectionFromUrl('redis://:a%2Fb%40c%3D@host:6380');
    expect(opts.password).toBe('a/b@c=');
    expect(opts).not.toHaveProperty('username');
    expect(opts.port).toBe(6380);
  });

  it('numero do banco no caminho', () => {
    expect(redisConnectionFromUrl('redis://host:6379/2').db).toBe(2);
    expect(redisConnectionFromUrl('redis://host:6379/')).not.toHaveProperty('db');
  });

  it('recusa protocolo que nao e Redis e banco que nao e numero', () => {
    expect(() => redisConnectionFromUrl('http://host:6379')).toThrow(/redis:\/\/ ou rediss:\/\//);
    expect(() => redisConnectionFromUrl('redis://host:6379/abc')).toThrow(/banco/);
  });
});
