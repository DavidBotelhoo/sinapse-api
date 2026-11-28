import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import type { Env } from '../../config/env';
import { redisConnectionFromUrl } from '../../config/redis';
import { MAIL_QUEUE } from './mail.types';
import { MailService } from './mail.service';
import { MailProcessor } from './mail.processor';
import { MailTransport, mailTransporterProvider } from './mail.transport';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: redisConnectionFromUrl(config.get('REDIS_URL', { infer: true })),
      }),
    }),
    BullModule.registerQueue({ name: MAIL_QUEUE }),
  ],
  providers: [MailService, MailProcessor, MailTransport, mailTransporterProvider],
  exports: [MailService],
})
export class MailModule {}
