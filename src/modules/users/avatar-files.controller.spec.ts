import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { StorageObjectNotFoundError } from '../storage/storage.service';
import { AvatarFilesController } from './avatar-files.controller';

const ANA = '0b7c1d2e-1111-4a5b-8c9d-aaaaaaaaaaaa';
const BIA = '0b7c1d2e-2222-4a5b-8c9d-bbbbbbbbbbbb';

function setup() {
  const storage = { getObject: jest.fn() };
  const tokens = {
    verifyAccess: jest.fn((token: string) => {
      if (token === 'sessao-ana') return Promise.resolve({ sub: ANA, email: 'ana@x.com' });
      if (token === 'sessao-bia') return Promise.resolve({ sub: BIA, email: 'bia@x.com' });
      return Promise.reject(new Error('token invalido ou vencido'));
    }),
  };
  const res = { set: jest.fn(), send: jest.fn() };
  const controller = new AvatarFilesController(storage as never, tokens as never);
  return { controller, storage, tokens, res };
}

const req = (session?: string) => ({ cookies: session ? { sn_access: session } : {} }) as never;

async function statusOf(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AppException) return err.getStatus();
    throw err;
  }
  throw new Error('esperava erro');
}

describe('AvatarFilesController', () => {
  describe('miniatura (a que os outros veem)', () => {
    it.each([
      ['sem login', undefined],
      ['outra pessoa', 'sessao-bia'],
      ['a dona', 'sessao-ana'],
    ])('%s: le do storage e responde com o tipo certo', async (_quem, session) => {
      const { controller, storage, tokens, res } = setup();
      const body = Buffer.from('webp');
      storage.getObject.mockResolvedValue(body);

      await controller.get(`${ANA}-64.webp`, req(session), res as never);

      expect(storage.getObject).toHaveBeenCalledWith(`avatars/${ANA}-64.webp`);
      expect(res.set).toHaveBeenCalledWith(
        expect.objectContaining({
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        }),
      );
      expect(res.send).toHaveBeenCalledWith(body);
      // Publica: nem confere a sessao.
      expect(tokens.verifyAccess).not.toHaveBeenCalled();
    });
  });

  describe('foto grande (so a dona)', () => {
    it('a dona logada: recebe a foto, sem cache compartilhado', async () => {
      const { controller, storage, res } = setup();
      const body = Buffer.from('grande');
      storage.getObject.mockResolvedValue(body);

      await controller.get(`${ANA}.webp`, req('sessao-ana'), res as never);

      expect(storage.getObject).toHaveBeenCalledWith(`avatars/${ANA}.webp`);
      expect(res.set).toHaveBeenCalledWith(
        expect.objectContaining({
          'Content-Type': 'image/webp',
          'Cache-Control': 'private, no-cache',
        }),
      );
      expect(res.send).toHaveBeenCalledWith(body);
    });

    it.each([
      ['sem login', undefined],
      ['outra pessoa logada', 'sessao-bia'],
      ['sessao vencida ou invalida', 'vencida'],
    ])('%s: 404 sem ler o storage', async (_quem, session) => {
      const { controller, storage, res } = setup();

      expect(await statusOf(controller.get(`${ANA}.webp`, req(session), res as never))).toBe(
        HttpStatus.NOT_FOUND,
      );
      expect(storage.getObject).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
    });

    it('adivinhando pela miniatura (tirando o -64): 404 para os outros', async () => {
      const { controller, storage, res } = setup();
      const thumbUrl = `${ANA}-64.webp`;
      const guessed = thumbUrl.replace('-64', '');

      expect(await statusOf(controller.get(guessed, req('sessao-bia'), res as never))).toBe(
        HttpStatus.NOT_FOUND,
      );
      expect(storage.getObject).not.toHaveBeenCalled();
    });

    it('foto antiga em JPG ou PNG: tipo pela extensao, tambem so para a dona', async () => {
      const { controller, storage, res } = setup();
      storage.getObject.mockResolvedValue(Buffer.from('x'));

      await controller.get(`${ANA}.JPG`, req('sessao-ana'), res as never);
      expect(res.set).toHaveBeenCalledWith(
        expect.objectContaining({ 'Content-Type': 'image/jpeg' }),
      );

      expect(await statusOf(controller.get(`${ANA}.png`, req(), res as never))).toBe(
        HttpStatus.NOT_FOUND,
      );
    });

    it('arquivo que nao e de ninguem (nem miniatura): 404 mesmo logado', async () => {
      const { controller, storage, res } = setup();

      expect(await statusOf(controller.get('legado.webp', req('sessao-ana'), res as never))).toBe(
        HttpStatus.NOT_FOUND,
      );
      expect(storage.getObject).not.toHaveBeenCalled();
    });
  });

  it.each(['../imports/a.pdf', '..', 'a.pdf', 'a.webp.pdf', 'sem-extensao', '.webp', 'a b.webp'])(
    'nome fora do padrao (%s): 404 sem ler o storage',
    async (file) => {
      const { controller, storage, res } = setup();
      expect(await statusOf(controller.get(file, req('sessao-ana'), res as never))).toBe(
        HttpStatus.NOT_FOUND,
      );
      expect(storage.getObject).not.toHaveBeenCalled();
    },
  );

  it('foto que nao existe: 404', async () => {
    const { controller, storage, res } = setup();
    storage.getObject.mockRejectedValue(new StorageObjectNotFoundError(`avatars/${ANA}-64.webp`));

    expect(await statusOf(controller.get(`${ANA}-64.webp`, req(), res as never))).toBe(
      HttpStatus.NOT_FOUND,
    );
    expect(res.send).not.toHaveBeenCalled();
  });

  it('falha do storage (rede, permissao) nao vira 404', async () => {
    const { controller, storage, res } = setup();
    const boom = new Error('bucket fora do ar');
    storage.getObject.mockRejectedValue(boom);

    await expect(controller.get(`${ANA}-64.webp`, req(), res as never)).rejects.toBe(boom);
  });
});
