import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { ImportsProcessor } from './imports.processor';
import { ImportsCleanupService } from './imports-cleanup.service';
import { PatternPairExtractor } from './extract/pattern-pair-extractor';
import { PairExtractor } from './extract/pair-extractor';
import { IMPORTS_QUEUE } from './imports.types';
import { OralCoreModule } from '../oral/core/oral-core.module';

@Module({
  imports: [BullModule.registerQueue({ name: IMPORTS_QUEUE }), OralCoreModule],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    ImportsProcessor,
    ImportsCleanupService,
    PatternPairExtractor,
    { provide: PairExtractor, useExisting: PatternPairExtractor },
  ],
  exports: [ImportsService],
})
export class ImportsModule {}
