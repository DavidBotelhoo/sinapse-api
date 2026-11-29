import type { ExecutionContext } from '@nestjs/common';
import { AccountThrottlerGuard } from './account-throttler.guard';

// Expoe o getTracker (protegido) para o teste.
class TestGuard extends AccountThrottlerGuard {
  tracker(req: Record<string, unknown>, ctx: ExecutionContext): Promise<string> {
    return this.getTracker(req, ctx);
  }
}

const ctx = {
  getHandler: () => function handler() {},
  getClass: () => class Controller {},
} as unknown as ExecutionContext;

function setup({ isPublic = false } = {}) {
  const tokens = {
    verifyAccess: jest.fn((token: string) => {
      if (token === 'valido-ana') return Promise.resolve({ sub: 'ana-id', email: 'ana@x.com' });
      if (token === 'valido-bia') return Promise.resolve({ sub: 'bia-id', email: 'bia@x.com' });
      return Promise.reject(new Error('token invalido ou vencido'));
    }),
  };
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(isPublic) };
  const guard = new TestGuard([], {} as never, reflector as never, tokens as never);
  return { guard, tokens };
}

// O IP que o Express calculou (com o TRUST_PROXY), o mesmo para todo mundo que passa pelo
// servidor do web.
const SERVIDOR_DO_WEB = '3.140.10.20';
const req = (cookie?: string) => ({
  ip: SERVIDOR_DO_WEB,
  cookies: cookie ? { sn_access: cookie } : {},
});

describe('AccountThrottlerGuard: quem conta no limite', () => {
  it('logado em rota protegida: conta pela conta, nao pelo IP', async () => {
    const { guard } = setup();
    await expect(guard.tracker(req('valido-ana'), ctx)).resolves.toBe('user:ana-id');
  });

  it('duas contas atras do mesmo IP (servidor do web) tem limites separados', async () => {
    const { guard } = setup();
    const ana = await guard.tracker(req('valido-ana'), ctx);
    const bia = await guard.tracker(req('valido-bia'), ctx);
    expect(ana).not.toBe(bia);
  });

  it('sem sessao: conta pelo IP', async () => {
    const { guard, tokens } = setup();
    await expect(guard.tracker(req(), ctx)).resolves.toBe(`ip:${SERVIDOR_DO_WEB}`);
    expect(tokens.verifyAccess).not.toHaveBeenCalled();
  });

  it('sessao invalida ou vencida: conta pelo IP (e nao quebra)', async () => {
    const { guard } = setup();
    await expect(guard.tracker(req('vencido'), ctx)).resolves.toBe(`ip:${SERVIDOR_DO_WEB}`);
  });

  it('rota publica (login, cadastro, senha): sempre pelo IP, mesmo logado', async () => {
    const { guard, tokens } = setup({ isPublic: true });
    await expect(guard.tracker(req('valido-ana'), ctx)).resolves.toBe(`ip:${SERVIDOR_DO_WEB}`);
    expect(tokens.verifyAccess).not.toHaveBeenCalled();
  });

  it('conta e IP nunca se confundem (prefixos diferentes)', async () => {
    const { guard } = setup();
    const porIp = await guard.tracker({ ip: 'ana-id', cookies: {} }, ctx);
    expect(porIp).not.toBe('user:ana-id');
  });
});
