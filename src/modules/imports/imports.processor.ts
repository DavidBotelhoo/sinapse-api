import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { IDLE_FRIENDLY_WORKER_OPTIONS } from '../../common/queue/worker-options';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ImportKind, ImportStatus } from '../../generated/prisma/enums';
import { OralImportExtractor, needsReview } from '../oral/core/oral-import-extractor';
import { extractText, type SupportedMime } from './extract/text-extractors';
import { PatternPairExtractor } from './extract/pattern-pair-extractor';
import { ImportsCleanupService } from './imports-cleanup.service';
import {
  IMPORTS_QUEUE,
  type ExtractJobData,
  type ImportsJobData,
  type ImportsJobName,
} from './imports.types';

@Processor(IMPORTS_QUEUE, IDLE_FRIENDLY_WORKER_OPTIONS)
export class ImportsProcessor extends WorkerHost {
  private readonly logger = new Logger(ImportsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly extractor: PatternPairExtractor,
    private readonly cleanup: ImportsCleanupService,
    private readonly oral: OralImportExtractor,
  ) {
    super();
  }

  async process(job: Job<ImportsJobData, void, ImportsJobName>): Promise<void> {
    switch (job.name) {
      case 'extract':
        return this.runExtraction(job as Job<ExtractJobData>);
      // Agendado pelo BullMQ ate a versao anterior; um job que ficou na fila ainda funciona.
      case 'cleanup-stale':
        await this.cleanup.run();
        return;
      default:
        this.logger.warn({ jobName: job.name }, 'Job de imports desconhecido.');
    }
  }

  private async runExtraction(job: Job<ExtractJobData>): Promise<void> {
    const { importJobId } = job.data;
    const record = await this.prisma.importJob.findUnique({ where: { id: importJobId } });
    if (!record) {
      this.logger.warn({ importJobId }, 'ImportJob desapareceu antes da extracao.');
      return;
    }
    if (record.status === ImportStatus.CONSUMED || record.status === ImportStatus.READY) {
      return;
    }

    await this.prisma.importJob.update({
      where: { id: importJobId },
      data: { status: ImportStatus.PROCESSING, error: null },
    });

    try {
      const buffer = await this.storage.getObject(record.fileKey);
      const text = await extractText(buffer, record.mimeType as SupportedMime);
      // Oral: pairsMissingAnswer conta as perguntas para revisar (incompletas ou escritas pela IA).
      const { pairs, pairsFound, pairsMissingAnswer } =
        record.kind === ImportKind.ORAL
          ? await this.extractOral(text)
          : await this.extractFlashcards(text);

      await this.prisma.importJob.update({
        where: { id: importJobId },
        data: {
          status: ImportStatus.READY,
          pairs,
          pairsFound,
          pairsMissingAnswer,
          error: null,
        },
      });
    } catch (err) {
      this.logger.error({ err, importJobId }, 'Falha ao extrair pares do import.');
      await this.prisma.importJob.update({
        where: { id: importJobId },
        data: {
          status: ImportStatus.FAILED,
          error: 'Não conseguimos ler esse arquivo. Tente outro PDF ou Word.',
        },
      });
      throw err;
    }
  }

  private async extractFlashcards(text: string) {
    const pairs = await this.extractor.extract(text);
    return {
      pairs,
      pairsFound: pairs.length,
      pairsMissingAnswer: pairs.filter((p) => p.answer === null).length,
    };
  }

  private async extractOral(text: string) {
    const pairs = await this.oral.extract(text);
    return {
      pairs,
      pairsFound: pairs.length,
      pairsMissingAnswer: pairs.filter(needsReview).length,
    };
  }
}
