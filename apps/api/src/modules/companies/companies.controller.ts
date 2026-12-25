import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { companyAssignSchema, companyAssigneesQuerySchema, companyDeleteSchema, companyImportCommitSchema, companyImportMultipartSchema,
  companyImportPreviewSchema, companyListQuerySchema, idParamsSchema, type CompanyImportCommitInput } from '@hala/shared';
import { CheckPolicy } from '../../common/check-policy.decorator.js';
import { type AuthenticatedRequest } from '../../common/auth.types.js';
import { COMPANY_IMPORT_MAX_BYTES } from './company-import-parser.js';
import { CompaniesService } from './companies.service.js';

@ApiTags('companies')
@ApiBearerAuth()
@Controller('companies')
export class CompaniesController {
  constructor(@Inject(CompaniesService) private readonly companies: CompaniesService) {}

  @Get('capabilities')
  @CheckPolicy('companies:read')
  @ApiOperation({ summary: 'Report whether company import is enabled for the current tenant and user' })
  capabilities(@Req() request: AuthenticatedRequest) { return this.companies.capabilities(request.principal); }

  @Get()
  @CheckPolicy('companies:read')
  @ApiOperation({ summary: 'List companies visible to the current user on one WhatsApp number' })
  @ApiQuery({ name: 'accountId', required: true, type: String })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'country', required: false, type: String })
  @ApiQuery({ name: 'owner', required: false, enum: ['me', 'unassigned'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  list(@Req() request: AuthenticatedRequest, @Query({ schema: companyListQuerySchema }) query: unknown) {
    return this.companies.list(request.principal, query);
  }

  @Post('assign')
  @CheckPolicy('companies:assign')
  @ApiOperation({ summary: 'Assign, distribute or unassign selected or filtered companies on one WhatsApp number' })
  @ApiBody({ schema: { type: 'object', required: ['accountId', 'ownerUserIds'], properties: { accountId: { type: 'string' },
    companyIds: { type: 'array', items: { type: 'string' } }, filter: { type: 'object' }, ownerUserIds: { type: 'array', items: { type: 'string' } } } } })
  assign(@Req() request: AuthenticatedRequest, @Body({ schema: companyAssignSchema }) body: unknown) {
    return this.companies.assign(request.principal, body);
  }

  @Post('delete')
  @CheckPolicy('companies:delete')
  @ApiOperation({ summary: 'Permanently delete selected or filtered companies on one WhatsApp number' })
  @ApiBody({ schema: { type: 'object', required: ['accountId', 'expectedCount'], properties: { accountId: { type: 'string' },
    companyIds: { type: 'array', items: { type: 'string' } }, filter: { type: 'object' }, expectedCount: { type: 'integer', minimum: 1 } } } })
  remove(@Req() request: AuthenticatedRequest, @Body({ schema: companyDeleteSchema }) body: unknown) {
    return this.companies.remove(request.principal, body);
  }

  @Get('assignees')
  @CheckPolicy('companies:assign')
  @ApiOperation({ summary: 'List active employees who can access the selected WhatsApp number and company records' })
  @ApiQuery({ name: 'accountId', required: true, type: String })
  assignees(@Req() request: AuthenticatedRequest, @Query({ schema: companyAssigneesQuerySchema }) query: unknown) {
    const input = companyAssigneesQuerySchema.parse(query);
    return this.companies.assignees(request.principal, input.accountId);
  }

  @Post('imports/preview')
  @CheckPolicy('companies:import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: COMPANY_IMPORT_MAX_BYTES, files: 1, fields: 2, fieldSize: 8192 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Read a bounded CSV/XLSX file, map columns, and preview company matches without writing companies' })
  @ApiBody({ schema: { type: 'object', required: ['accountId', 'file'], properties: {
    accountId: { type: 'string' }, mapping: { type: 'string', description: 'Optional JSON field-to-column-index mapping' },
    file: { type: 'string', format: 'binary' }
  } } })
  preview(@Req() request: AuthenticatedRequest, @Body({ schema: companyImportMultipartSchema }) rawBody: unknown,
    @UploadedFile() file?: Express.Multer.File) {
    if (!file?.buffer) throw new BadRequestException('اختر ملف CSV أو XLSX أولًا');
    const body = companyImportMultipartSchema.parse(rawBody);
    let mapping: unknown;
    if (body.mapping !== undefined) {
      try { mapping = JSON.parse(body.mapping); }
      catch { throw new BadRequestException('تعيين الأعمدة غير صالح'); }
    }
    const input = companyImportPreviewSchema.parse({ accountId: body.accountId, mapping });
    return this.companies.preview(request.principal, input.accountId, file.originalname, file.buffer, input.mapping);
  }

  @Post('imports/:id/commit')
  @CheckPolicy('companies:import')
  @ApiOperation({ summary: 'Commit an explicitly reviewed company import with retry-safe row decisions and round-robin assignment' })
  @ApiBody({ schema: { type: 'object', required: ['decisions', 'assignment'], properties: {
    decisions: { type: 'array', items: { type: 'object', required: ['rowNumber', 'action'], properties: {
      rowNumber: { type: 'integer' }, action: { type: 'string', enum: ['create', 'update', 'ignore'] }, matchCompanyId: { type: 'string' }
    } } },
    assignment: { type: 'object', required: ['ownerUserIds'], properties: { ownerUserIds: { type: 'array', items: { type: 'string' } }, country: { type: 'string' } } }
  } } })
  commit(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string },
    @Body({ schema: companyImportCommitSchema }) body: CompanyImportCommitInput) {
    const batchId = params.id;
    if (!batchId || !/^[a-f\d]{24}$/i.test(batchId)) throw new BadRequestException('معرّف دفعة الاستيراد غير صالح');
    return this.companies.commit(request.principal, batchId, body);
  }
}
