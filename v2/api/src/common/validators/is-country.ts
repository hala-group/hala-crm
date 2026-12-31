import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn } from 'class-validator';
import { COUNTRIES, findCountry } from '../utils/countries';

const codes = COUNTRIES.map(({ code }) => code);

/** A country of the list, given by its code or name; the property gets the code. */
export const IsCountry = () =>
  applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? (findCountry(value)?.code ?? value) : value)),
    IsIn(codes, { message: 'الدولة غير معروفة' }),
  );
