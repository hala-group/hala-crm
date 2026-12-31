import { ApiProperty, ApiPropertyOptional, IntersectionType, PickType } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsMongoId, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { LeadStage } from '../../leads/entities/lead.entity';

/** The numbers of the report that open a list. */
export enum ReportMetric {
  /** Leads for which the service was recorded in the period. */
  LEADS = 'leads',
  /** Those of them who ordered it. */
  ORDERED = 'ordered',
  /** Orders of the period, whose items make up the sales. */
  ORDERS = 'orders',
  /** Leads who were contacted in the period and have no service. */
  WITHOUT_SERVICE = 'without_service',
}

export class ServiceReportFilterDto {
  @ApiPropertyOptional({ description: 'Start of the period' })
  @IsDateString()
  @IsOptional()
  startDate?: string;

  @ApiPropertyOptional({ description: 'End of the period' })
  @IsDateString()
  @IsOptional()
  endDate?: string;

  @ApiPropertyOptional({ description: 'One service only' })
  @IsMongoId()
  @IsOptional()
  service_id?: string;

  @ApiPropertyOptional({ description: 'Leads and orders of one employee' })
  @IsMongoId()
  @IsOptional()
  user_id?: string;

  @ApiPropertyOptional({ description: 'Source of the leads; "other" for those without one' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  source?: string;
}

export class ServiceReportListDto extends IntersectionType(
  ServiceReportFilterDto,
  PickType(PaginationQueryDto, ['page', 'pageSize'] as const),
) {
  @ApiProperty({ enum: ReportMetric })
  @IsEnum(ReportMetric)
  metric: ReportMetric;

  @ApiPropertyOptional({ enum: LeadStage, description: 'Leads of one stage; only with the metric "leads"' })
  @IsEnum(LeadStage)
  @IsOptional()
  stage?: LeadStage;
}

export class ServiceReportExportDto extends ServiceReportFilterDto {
  @ApiPropertyOptional({ enum: ReportMetric, description: 'Only the list behind this number; without it, the whole report' })
  @IsEnum(ReportMetric)
  @IsOptional()
  metric?: ReportMetric;

  @ApiPropertyOptional({ enum: LeadStage })
  @IsEnum(LeadStage)
  @IsOptional()
  stage?: LeadStage;
}
