import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsMongoId } from 'class-validator';

export enum ReassignLeadsScope {
  OPEN_ONLY = 'open_only',
  ALL = 'all',
}

export enum ReassignOrdersScope {
  ACTIVE_ONLY = 'active_only',
  ALL = 'all',
}

export class ReassignDataDto {
  @IsNotEmpty({ message: 'معرف الموظف المحول منه مطلوب' })
  @IsMongoId({ message: 'معرف الموظف المحول منه غير صالح' })
  from_user_id: string;

  @IsNotEmpty({ message: 'معرف الموظف المحول إليه مطلوب' })
  @IsMongoId({ message: 'معرف الموظف المحول إليه غير صالح' })
  to_user_id: string;

  @IsOptional()
  @IsBoolean()
  reassign_leads?: boolean = true;

  @IsOptional()
  @IsEnum(ReassignLeadsScope)
  leads_scope?: ReassignLeadsScope = ReassignLeadsScope.OPEN_ONLY;

  @IsOptional()
  @IsBoolean()
  reassign_orders?: boolean = true;

  @IsOptional()
  @IsEnum(ReassignOrdersScope)
  orders_scope?: ReassignOrdersScope = ReassignOrdersScope.ACTIVE_ONLY;
}
