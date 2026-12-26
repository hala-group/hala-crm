import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { individualAssignSchema, individualAssigneesQuerySchema, individualDeleteSchema, individualImportCommitSchema, individualImportMultipartSchema,
  individualImportPreviewSchema, individualListQuerySchema, idParamsSchema, type IndividualImportCommitInput } from '@hala/shared';
import { CheckPolicy } from '../../common/check-policy.decorator.js';
import { type AuthenticatedRequest } from '../../common/auth.types.js';
import { IMPORT_MAX_BYTES } from '../directory/directory-import-parser.js';
import { IndividualsService } from './individuals.service.js';

@ApiTags('individuals')
@ApiBearerAuth()
@Controller('individuals')
export class IndividualsController {
  constructor(@Inject(IndividualsService) private readonly individuals: IndividualsService) {}

  @Get('capabilities')
  @CheckPolicy('individuals:read')
  @ApiOperation({ summary: 'Report whether individual import is enabled for the current tenant and user' })
  capabilities(@Req() request: AuthenticatedRequest) { return this.individuals.capabilities(request.principal); }

  @Get()
  @CheckPolicy('individuals:read')
  @ApiOperation({ summary: 'List individuals visible to the current user on one WhatsApp number' })
  @ApiQuery({ name: 'accountId', required: true, type: String })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'country', required: false, type: String })
  @ApiQuery({ name: 'owner', required: false, enum: ['me', 'unassigned'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  list(@Req() request: AuthenticatedRequest, @Query({ schema: individualListQuerySchema }) query: unknown) {
    return this.individuals.list(request.principal, query);
  }

  @Post('assign')
  @CheckPolicy('individuals:assign')
  @ApiOperation({ summary: 'Assign, distribute or unassign selected or filtered individuals on one WhatsApp number' })
  @ApiBody({ schema: { type: 'object', required: ['accountId', 'ownerUserIds'], properties: { accountId: { type: 'string' },
    individualIds: { type: 'array', items: { type: 'string' } }, filter: { type: 'object' }, ownerUserIds: { type: 'array', items: { type: 'string' } } } } })
  assign(@Req() request: AuthenticatedRequest, @Body({ schema: individualAssignSchema }) body: unknown) {
    return this.individuals.assign(request.principal, body);
  }

  @Post('delete')
  @CheckPolicy('individuals:delete')
  @ApiOperation({ summary: 'Permanently delete selected or filtered individuals on one WhatsApp number' })
  @ApiBody({ schema: { type: 'object', required: ['accountId', 'expectedCount'], properties: { accountId: { type: 'string' },
    individualIds: { type: 'array', items: { type: 'string' } }, filter: { type: 'object' }, expectedCount: { type: 'integer', minimum: 1 } } } })
  remove(@Req() request: AuthenticatedRequest, @Body({ schema: individualDeleteSchema }) body: unknown) {
    return this.individuals.remove(request.principal, body);
  }

  @Get('assignees')
  @CheckPolicy('individuals:assign')
  @ApiOperation({ summary: 'List active employees who can access the selected WhatsApp number and individual records' })
  @ApiQuery({ name: 'accountId', required: true, type: String })
  assignees(@Req() request: AuthenticatedRequest, @Query({ schema: individualAssigneesQuerySchema }) query: unknown) {
    const input = individualAssigneesQuerySchema.parse(query);
    return this.individuals.assignees(request.principal, input.accountId);
  }

  @Post('imports/preview')
  @CheckPolicy('individuals:import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES, files: 1, fields: 2, fieldSize: 8192 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Read a bounded CSV/XLSX file, map columns, and preview individual matches without writing individuals' })
  @ApiBody({ schema: { type: 'object', required: ['accountId', 'file'], properties: {
    accountId: { type: 'string' }, mapping: { type: 'string', description: 'Optional JSON field-to-column-index mapping' },
    file: { type: 'string', format: 'binary' }
  } } })
  preview(@Req() request: AuthenticatedRequest, @Body({ schema: individualImportMultipartSchema }) rawBody: unknown,
    @UploadedFile() file?: Express.Multer.File) {
    if (!file?.buffer) throw new BadRequestException('اختر ملف CSV أو XLSX أولًا');
    const body = individualImportMultipartSchema.parse(rawBody);
    let mapping: unknown;
    if (body.mapping !== undefined) {
      try { mapping = JSON.parse(body.mapping); }
      catch { throw new BadRequestException('تعيين الأعمدة غير صالح'); }
    }
    const input = individualImportPreviewSchema.parse({ accountId: body.accountId, mapping });
    return this.individuals.preview(request.principal, input.accountId, file.originalname, file.buffer, input.mapping);
  }

  @Post('imports/:id/commit')
  @CheckPolicy('individuals:import')
  @ApiOperation({ summary: 'Commit an explicitly reviewed individual import with retry-safe row decisions and round-robin assignment' })
  @ApiBody({ schema: { type: 'object', required: ['decisions', 'assignment'], properties: {
    decisions: { type: 'array', items: { type: 'object', required: ['rowNumber', 'action'], properties: {
      rowNumber: { type: 'integer' }, action: { type: 'string', enum: ['create', 'update', 'ignore'] }, matchIndividualId: { type: 'string' }
    } } },
    assignment: { type: 'object', required: ['ownerUserIds'], properties: { ownerUserIds: { type: 'array', items: { type: 'string' } }, country: { type: 'string' } } }
  } } })
  commit(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string },
    @Body({ schema: individualImportCommitSchema }) body: IndividualImportCommitInput) {
    const batchId = params.id;
    if (!batchId || !/^[a-f\d]{24}$/i.test(batchId)) throw new BadRequestException('معرّف دفعة الاستيراد غير صالح');
    return this.individuals.commit(request.principal, batchId, body);
  }
}
