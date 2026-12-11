import { Module } from '@nestjs/common';
import { OralAiClient } from './oral-ai.client';
import { OralGrader } from './oral-grader';
import { OralImportExtractor } from './oral-import-extractor';
import { OralRubricWriter } from './oral-rubric-writer';

// O que o Oral compartilha com a importação (o processor da fila "imports" lê os arquivos do
// Oral também, para não abrir um segundo worker no Redis).
@Module({
  providers: [OralAiClient, OralGrader, OralRubricWriter, OralImportExtractor],
  exports: [OralGrader, OralImportExtractor],
})
export class OralCoreModule {}
