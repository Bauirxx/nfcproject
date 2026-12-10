import { Module } from '@nestjs/common';
import { LocalImagesController } from '../uploads/local-images.controller';
import { PublicCardService } from './public-card.service';
import { PublicController } from './public.controller';

/**
 * Módulo `sharing` (página pública, VCF e eventos públicos). Inclui a rota que serve as imagens do driver
 * local dos uploads (ADR-0030), porque é servida sem sessão, como o resto daqui.
 */
@Module({ controllers: [PublicController, LocalImagesController], providers: [PublicCardService] })
export class PublicModule {}
