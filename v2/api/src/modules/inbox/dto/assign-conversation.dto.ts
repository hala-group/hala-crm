import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId, ValidateIf } from 'class-validator';

export class AssignConversationDto {
  @ApiProperty({ type: String, nullable: true, description: 'الموظف المسؤول، أو null لإلغاء التعيين' })
  @ValidateIf(({ user_id }: AssignConversationDto) => user_id !== null)
  @IsMongoId({ message: 'الموظف المحدد غير صالح' })
  user_id: string | null;
}

export class AssigneeDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;
}

export class AssigneeChoicesDto {
  @ApiProperty({ description: 'هل يمكن للمستخدم الحالي تغيير المسؤول' })
  can_change: boolean;

  @ApiProperty({ type: [AssigneeDto] })
  users: AssigneeDto[];
}
