import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportStatus } from '../../generated/prisma/enums';
import { StorageService } from '../storage/storage.service';
import {
  IMPORTS_QUEUE,
  LEGACY_CLEANUP_SCHEDULER_ID,
  type ImportsJobData,
  type ImportsJobName,
} from './imports.types';

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
export const CLEANUP_EVERY_MS = 60 * 60 * 1000;
// Primeira limpeza um pouco depois de subir: a API pode ter dormido (plano gratis) e o timer
// de 1 h nao roda enquanto ela esta parada.
export const FIRST_CLEANUP_AFTER_MS = 60 * 1000;
const BATCH = 100;

// Apaga importacoes nao usadas com mais de 24 h (o arquivo no storage e o registro).
// Roda num timer do proprio processo, e nao como job agendado do BullMQ: um job agendado fica
// sempre esperando na fila, e com ele o worker consulta o Redis a cada 10 s mesmo parado
// (limite do BullMQ), o que estoura o plano gratis de Redis cobrado por comando.
@Injectable()
export class ImportsCleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ImportsCleanupService.name);
  private interval: NodeJS.Timeout | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(IMPORTS_QUEUE)
    private readonly queue: Queue<ImportsJobData, void, ImportsJobName>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      // Versoes anteriores agendavam a limpeza no BullMQ; tira o agendamento se ainda existir.
      await this.queue.removeJobScheduler(LEGACY_CLEANUP_SCHEDULER_ID);
    } catch (err) {
      this.logger.warn({ err }, 'Nao consegui remover o agendamento antigo da limpeza.');
    }
    this.firstRun = setTimeout(() => void this.runSafely(), FIRST_CLEANUP_AFTER_MS);
    this.interval = setInterval(() => void this.runSafely(), CLEANUP_EVERY_MS);
    // Os timers nao seguram o processo aberto no desligamento.
    this.firstRun.unref();
    this.interval.unref();
  }

  onModuleDestroy(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.interval) clearInterval(this.interval);
    this.firstRun = null;
    this.interval = null;
  }

  /** Remove um lote de importacoes expiradas. Devolve quantas saiu. */
  async run(now: Date = new Date()): Promise<number> {
    const threshold = new Date(now.getTime() - STALE_AFTER_MS);
    const stale = await this.prisma.importJob.findMany({
      where: { createdAt: { lt: threshold }, status: { not: ImportStatus.CONSUMED } },
      select: { id: true, fileKey: true },
      take: BATCH,
    });
    for (const job of stale) {
      await this.storage.deleteObject(job.fileKey);
      // deleteMany: se outra instancia ja apagou, nao e erro.
      await this.prisma.importJob.deleteMany({ where: { id: job.id } });
    }
    if (stale.length > 0) {
      this.logger.log({ removed: stale.length }, 'Imports expirados removidos.');
    }
    return stale.length;
  }

  // Chamado pelos timers: nunca duas ao mesmo tempo e nunca derruba o processo.
  private async runSafely(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (err) {
      this.logger.error({ err }, 'Falha na limpeza de imports expirados.');
    } finally {
      this.running = false;
    }
  }
}
