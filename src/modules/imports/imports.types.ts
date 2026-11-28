export const IMPORTS_QUEUE = 'imports';

export type ImportsJobName = 'extract' | 'cleanup-stale';

export interface ExtractJobData {
  importJobId: string;
}

export interface CleanupJobData {
  // vazio — contexto global
  _marker?: never;
}

export type ImportsJobData = ExtractJobData | CleanupJobData;

// Id do agendamento que versoes anteriores criavam no BullMQ (hoje a limpeza roda num timer).
export const LEGACY_CLEANUP_SCHEDULER_ID: ImportsJobName = 'cleanup-stale';
