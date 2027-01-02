import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, ArrayUnique, IsIn, Matches } from 'class-validator';
import { DAY_KEYS } from '../../attendance/working-hours';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class WorkingHoursDto {
  @ApiProperty({ enum: DAY_KEYS, isArray: true })
  @IsIn(DAY_KEYS, { each: true })
  @ArrayUnique()
  @ArrayMinSize(1, { message: 'اختر يوم عمل واحداً على الأقل' })
  work_days: string[];

  @ApiProperty({ example: '09:00' })
  @Matches(TIME, { message: 'وقت بداية الدوام غير صالح' })
  start_time: string;

  @ApiProperty({ example: '17:00', description: 'Before the start time if the shift ends on the next day' })
  @Matches(TIME, { message: 'وقت نهاية الدوام غير صالح' })
  end_time: string;
}
