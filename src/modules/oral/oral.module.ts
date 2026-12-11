import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module';
import { GoogleTtsClient } from './core/google-tts.client';
import { OralCoreModule } from './core/oral-core.module';
import { OralController } from './oral.controller';
import { OralSpeechService } from './oral-speech.service';
import { OralService } from './oral.service';

@Module({
  imports: [ImportsModule, OralCoreModule],
  controllers: [OralController],
  providers: [OralService, OralSpeechService, GoogleTtsClient],
})
export class OralModule {}
