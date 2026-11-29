import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

export class LoginDto {
  @ApiProperty({ example: 'davi@example.com' })
  @IsEmail({}, { message: 'Email inválido.' })
  @MaxLength(254, { message: 'Email longo demais.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  email!: string;

  @ApiProperty({ example: 'minha-senha' })
  @IsString({ message: 'Informe a senha.' })
  @MaxLength(100, { message: 'Senha longa demais.' })
  password!: string;

  @ApiPropertyOptional({
    default: true,
    description:
      '"Manter conectado". true: 30 dias, renovados a cada uso. false: a sessao acaba ao fechar ' +
      'o navegador ou depois de 12 horas sem uso.',
  })
  // O ValidationPipe converte tipos sozinho e "false" (texto) viraria true: valida o valor
  // como veio, para so aceitar booleano de verdade.
  @Transform(({ obj }: { obj: Record<string, unknown> }) => obj.rememberMe)
  @IsOptional()
  @IsBoolean({ message: 'Valor inválido.' })
  rememberMe?: boolean;
}
