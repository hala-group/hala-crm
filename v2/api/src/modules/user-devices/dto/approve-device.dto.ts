import { IsBoolean, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ApproveDeviceDto {
  @ApiPropertyOptional({ description: 'تعيين الجهاز كجهاز رسمي للشركة', default: false })
  @IsOptional()
  @IsBoolean()
  is_company_device?: boolean;
}
