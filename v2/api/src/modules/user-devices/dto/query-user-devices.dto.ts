import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { UserDeviceStatus } from '../entities/user-device.entity';

export class QueryUserDevicesDto {
  @ApiPropertyOptional({ enum: UserDeviceStatus, description: 'فلترة حسب حالة الجهاز' })
  @IsOptional()
  @IsEnum(UserDeviceStatus)
  status?: UserDeviceStatus;

  @ApiPropertyOptional({ description: 'فلترة حسب كونه جهاز شركة' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  is_company_device?: boolean;

  @ApiPropertyOptional({ description: 'بحث باسم الموظف أو الجهاز أو المتصفح أو IP' })
  @IsOptional()
  @IsString()
  search?: string;
}
