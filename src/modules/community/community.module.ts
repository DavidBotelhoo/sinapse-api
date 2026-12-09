import { Module } from '@nestjs/common';
import { CardImagesModule } from '../card-images/card-images.module';
import { CommunityController } from './community.controller';
import { CommunityService } from './community.service';

@Module({
  imports: [CardImagesModule],
  controllers: [CommunityController],
  providers: [CommunityService],
})
export class CommunityModule {}
