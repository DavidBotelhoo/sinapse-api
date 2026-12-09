import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CardImageFilesController } from './card-image-files.controller';
import { CardImagesCleanupService } from './card-images-cleanup.service';
import { CardImagesController } from './card-images.controller';
import { CardImagesService } from './card-images.service';

@Module({
  imports: [forwardRef(() => AuthModule)],
  controllers: [CardImagesController, CardImageFilesController],
  providers: [CardImagesService, CardImagesCleanupService],
  exports: [CardImagesService],
})
export class CardImagesModule {}
