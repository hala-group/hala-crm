import { ApiProperty } from '@nestjs/swagger';

export class CustomerResponseDto {
  @ApiProperty({ example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' })
  id: string;

  @ApiProperty({ example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12' })
  tenant_id: string;

  @ApiProperty({ example: 'محمد علي' })
  name: string;

  @ApiProperty({ example: '+905321234567' })
  phone: string;

  @ApiProperty({ example: 'mohammed@example.com', nullable: true })
  email: string | null;

  @ApiProperty({ example: 'إسطنبول', nullable: true })
  city: string | null;

  @ApiProperty({ example: 'TR', nullable: true })
  country: string | null;

  @ApiProperty({ example: 'شارع الاستقلال 15، إسطنبول', nullable: true })
  address: string | null;

  @ApiProperty({ example: 30.0444, nullable: true })
  lat: number | null;

  @ApiProperty({ example: 31.2357, nullable: true })
  lng: number | null;

  @ApiProperty({ example: 'referral', nullable: true })
  source: string | null;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;
}
