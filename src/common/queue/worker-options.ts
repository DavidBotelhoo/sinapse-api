import type { WorkerOptions } from 'bullmq';

// Opcoes dos workers do BullMQ pensadas para Redis cobrado por comando (Upstash, que cobra
// tambem cada comando de dentro dos scripts Lua). Parado, cada worker faz um ciclo a cada
// drainDelay (espera bloqueante + um script, uns 8 comandos) e confere jobs travados a cada
// stalledInterval (outro script). Um job novo continua sendo pego na hora: a espera
// bloqueante acorda quando ele chega.
// Medido com os dois workers parados e a API ligada o mes todo: com os padroes (5 s e 30 s)
// e a limpeza agendada no BullMQ, passava de 6 milhoes de comandos/mes; com estes valores,
// perto de 150 mil.
export const IDLE_FRIENDLY_WORKER_OPTIONS = {
  drainDelay: 300, // segundos (a Upstash usa 300 no exemplo de BullMQ dela)
  stalledInterval: 10 * 60_000, // ms: job de worker que caiu volta para a fila em ate 10 min
} satisfies Partial<WorkerOptions>;
