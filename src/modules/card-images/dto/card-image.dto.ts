import { ApiProperty } from '@nestjs/swagger';

export class CardImageDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'Versao grande (WebP, ate 2048 px no lado maior).' })
  url!: string;
  @ApiProperty({ description: 'Miniatura (WebP, ate 320 px), para o verso e as listas.' })
  thumbUrl!: string;
  @ApiProperty({ example: 1600, description: 'Largura da versao grande.' }) width!: number;
  @ApiProperty({ example: 1200, description: 'Altura da versao grande.' }) height!: number;
}
