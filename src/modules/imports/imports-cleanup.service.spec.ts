import {
  CLEANUP_EVERY_MS,
  FIRST_CLEANUP_AFTER_MS,
  ImportsCleanupService,
  STALE_AFTER_MS,
} from './imports-cleanup.service';
import { LEGACY_CLEANUP_SCHEDULER_ID } from './imports.types';

function setup() {
  const prisma = {
    importJob: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const storage = { deleteObject: jest.fn().mockResolvedValue(undefined) };
  const queue = { removeJobScheduler: jest.fn().mockResolvedValue(true) };
  const svc = new ImportsCleanupService(prisma as never, storage as never, queue as never);
  return { svc, prisma, storage, queue };
}

// Deixa as promessas pendentes (o run() disparado pelo timer) terminarem. Guarda o
// setImmediate de verdade antes dos timers falsos entrarem.
const realSetImmediate = setImmediate;
const flush = (): Promise<void> => new Promise((resolve) => realSetImmediate(resolve));

describe('ImportsCleanupService.run', () => {
  it('apaga arquivo e registro das importacoes nao usadas com mais de 24 h', async () => {
    const { svc, prisma, storage } = setup();
    prisma.importJob.findMany.mockResolvedValue([
      { id: 'a', fileKey: 'imports/a.pdf' },
      { id: 'b', fileKey: 'imports/b.docx' },
    ]);
    const now = new Date('2026-11-28T12:00:00Z');

    await expect(svc.run(now)).resolves.toBe(2);

    expect(prisma.importJob.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          createdAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) },
          status: { not: 'CONSUMED' },
        },
      }),
    );
    expect(storage.deleteObject).toHaveBeenCalledWith('imports/a.pdf');
    expect(storage.deleteObject).toHaveBeenCalledWith('imports/b.docx');
    // deleteMany: registro ja apagado por outra instancia nao e erro.
    expect(prisma.importJob.deleteMany).toHaveBeenCalledWith({ where: { id: 'a' } });
    expect(prisma.importJob.deleteMany).toHaveBeenCalledWith({ where: { id: 'b' } });
  });

  it('nada expirado: nao apaga nada', async () => {
    const { svc, storage, prisma } = setup();
    await expect(svc.run()).resolves.toBe(0);
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(prisma.importJob.deleteMany).not.toHaveBeenCalled();
  });
});

describe('ImportsCleanupService: timers', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('ao subir, tira o agendamento antigo do BullMQ', async () => {
    const { svc, queue } = setup();
    await svc.onApplicationBootstrap();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith(LEGACY_CLEANUP_SCHEDULER_ID);
    svc.onModuleDestroy();
  });

  it('sem Redis para tirar o agendamento antigo: a API sobe mesmo assim', async () => {
    const { svc, queue } = setup();
    queue.removeJobScheduler.mockRejectedValue(new Error('redis fora do ar'));
    await expect(svc.onApplicationBootstrap()).resolves.toBeUndefined();
    svc.onModuleDestroy();
  });

  it('primeira limpeza 1 min depois de subir e depois a cada 1 h', async () => {
    const { svc, prisma } = setup();
    await svc.onApplicationBootstrap();
    expect(prisma.importJob.findMany).not.toHaveBeenCalled();

    jest.advanceTimersByTime(FIRST_CLEANUP_AFTER_MS);
    await flush();
    expect(prisma.importJob.findMany).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(CLEANUP_EVERY_MS - FIRST_CLEANUP_AFTER_MS);
    await flush();
    expect(prisma.importJob.findMany).toHaveBeenCalledTimes(2);

    svc.onModuleDestroy();
  });

  it('falha numa limpeza nao derruba o processo e a proxima roda normal', async () => {
    const { svc, prisma } = setup();
    prisma.importJob.findMany.mockRejectedValueOnce(new Error('banco fora do ar'));
    await svc.onApplicationBootstrap();

    jest.advanceTimersByTime(FIRST_CLEANUP_AFTER_MS);
    await flush();
    jest.advanceTimersByTime(CLEANUP_EVERY_MS - FIRST_CLEANUP_AFTER_MS);
    await flush();

    expect(prisma.importJob.findMany).toHaveBeenCalledTimes(2);
    svc.onModuleDestroy();
  });

  it('ao desligar, os timers param', async () => {
    const { svc, prisma } = setup();
    await svc.onApplicationBootstrap();
    svc.onModuleDestroy();

    jest.advanceTimersByTime(CLEANUP_EVERY_MS * 3);
    await flush();
    expect(prisma.importJob.findMany).not.toHaveBeenCalled();
  });
});
