import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { cardImageKey, cardImageThumbKey } from './card-image.keys';

export const ORPHAN_AFTER_MS = 24 * 60 * 60 * 1000;
export const CLEANUP_EVERY_MS = 60 * 60 * 1000;
// Primeira limpeza um pouco depois de subir (a API pode ter dormido e o timer nao roda parado).
export const FIRST_CLEANUP_AFTER_MS = 90 * 1000;
const BATCH = 100;

// Apaga imagens de card soltas ha mais de 24 h: enviadas e nunca usadas (o deck nao foi criado,
// a pessoa trocou ou tirou a imagem). Card excluido continua apontando para a dele, entao ela
// fica. Timer do proprio processo, como a limpeza de importacoes (sem job agendado no Redis).
@Injectable()
export class CardImagesCleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CardImagesCleanupService.name);
  private interval: NodeJS.Timeout | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  onApplicationBootstrap(): void {
    this.firstRun = setTimeout(() => void this.runSafely(), FIRST_CLEANUP_AFTER_MS);
    this.interval = setInterval(() => void this.runSafely(), CLEANUP_EVERY_MS);
    this.firstRun.unref();
    this.interval.unref();
  }

  onModuleDestroy(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.interval) clearInterval(this.interval);
    this.firstRun = null;
    this.interval = null;
  }

  /** Remove um lote de imagens soltas e expiradas. Devolve quantas saiu. */
  async run(now: Date = new Date()): Promise<number> {
    const threshold = new Date(now.getTime() - ORPHAN_AFTER_MS);
    const orphans = await this.prisma.cardImage.findMany({
      where: { createdAt: { lt: threshold }, questionOf: { is: null }, answerOf: { is: null } },
      select: { id: true },
      take: BATCH,
    });
    let removed = 0;
    for (const { id } of orphans) {
      // Apaga o registro primeiro, so se continuar solto: um card pode ter pegado a imagem entre
      // a busca e aqui (a FK impede apagar a que esta em uso).
      try {
        const deleted = await this.prisma.cardImage.deleteMany({
          where: { id, questionOf: { is: null }, answerOf: { is: null } },
        });
        if (deleted.count === 0) continue;
      } catch (err) {
        this.logger.warn({ err, id }, 'Imagem de card em uso; fica.');
        continue;
      }
      await Promise.all([
        this.storage.deleteObject(cardImageKey(id)),
        this.storage.deleteObject(cardImageThumbKey(id)),
      ]);
      removed += 1;
    }
    if (removed > 0) this.logger.log({ removed }, 'Imagens de card soltas removidas.');
    return removed;
  }

  // Chamado pelos timers: nunca duas ao mesmo tempo e nunca derruba o processo.
  private async runSafely(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (err) {
      this.logger.error({ err }, 'Falha na limpeza de imagens de card soltas.');
    } finally {
      this.running = false;
    }
  }
}
