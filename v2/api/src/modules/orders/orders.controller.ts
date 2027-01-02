import {
  Controller,
  Post,
  Body,
  Get,
  Param,
  Put,
  Patch,
  Delete,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { SearchOrdersDto } from './dto/search-orders.dto';
import { AddPaymentDto } from './dto/add-payment.dto';
import { AddExtraItemDto } from './dto/add-extra-item.dto';
import { SendInvoiceEmailDto } from './dto/send-invoice-email.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { sanitizeUploadedFileName } from '../../common/utils/file-name.util';
import { fileStore, sendStored } from '../../common/storage';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';

@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  @ApiOperation({ summary: 'Get all orders' })
  @ApiResponse({ status: 200, description: 'List of orders' })
  findAll(@TenantId() tenantId: string, @CurrentUser() user: any) {
    return this.ordersService.search(tenantId, {}, user);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP)
  @ApiOperation({ summary: 'Create a new order' })
  @ApiResponse({ status: 201, description: 'Order created successfully' })
  create(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body() createOrderDto: CreateOrderDto,
  ) {
    return this.ordersService.create(tenantId, createOrderDto, user);
  }

  @Post('search')
  @ApiOperation({ summary: 'Search orders securely' })
  @ApiResponse({ status: 200, description: 'List of matching orders' })
  search(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body() searchDto: SearchOrdersDto,
  ) {
    return this.ordersService.search(tenantId, searchDto, user);
  }

  @Get('historical-template')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'Download standard Excel template for historical orders import (Admin & Supervisor)' })
  async downloadHistoricalTemplate(@TenantId() tenantId: string, @Res() res: Response) {
    const buffer = await this.ordersService.generateHistoricalExcelTemplate(tenantId);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="hala_historical_orders_template.xlsx"',
    );
    res.send(buffer);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get order details including items and payments' })
  @ApiResponse({ status: 200, description: 'Order details' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  findOne(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
  ) {
    return this.ordersService.findOne(tenantId, id, user);
  }

  @Get(':id/invoice')
  @ApiOperation({ summary: 'Download the same invoice PDF used for email delivery' })
  @ApiResponse({ status: 200, description: 'Invoice PDF', content: { 'application/pdf': {} } })
  async getInvoice(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const pdf = await this.ordersService.getInvoicePdf(tenantId, id, user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="invoice.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update an existing order' })
  @ApiResponse({ status: 200, description: 'Order updated successfully' })
  update(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() updateOrderDto: UpdateOrderDto,
  ) {
    return this.ordersService.update(tenantId, id, updateOrderDto, user);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP)
  @ApiOperation({ summary: 'Edit an existing order and its customer and items' })
  @ApiResponse({ status: 200, description: 'Updated order details' })
  updateFull(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() updateOrderDto: UpdateOrderDto,
  ) {
    return this.ordersService.update(tenantId, id, updateOrderDto, user);
  }

  @Post(':id/payments')
  @ApiOperation({ summary: 'Add a payment to an order' })
  @ApiResponse({ status: 201, description: 'Payment recorded successfully' })
  addPayment(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() addPaymentDto: AddPaymentDto,
  ) {
    return this.ordersService.addPayment(tenantId, id, addPaymentDto, user);
  }

  @Post(':id/extra-items')
  @ApiOperation({ summary: 'Add a custom extra line item or fee to the order invoice' })
  @ApiResponse({ status: 201, description: 'Extra item added and total recalculated successfully' })
  addExtraItem(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() addExtraItemDto: AddExtraItemDto,
  ) {
    return this.ordersService.addExtraItem(tenantId, id, addExtraItemDto, user);
  }

  @Delete(':id/extra-items/:itemId')
  @ApiOperation({ summary: 'Remove a custom line item from the order invoice' })
  @ApiResponse({ status: 200, description: 'Extra item removed and total recalculated successfully' })
  removeExtraItem(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
  ) {
    return this.ordersService.removeExtraItem(tenantId, id, itemId, user);
  }

  @Get(':id/invoice-senders')
  @ApiOperation({ summary: 'Mailboxes that the invoice of this order can leave from' })
  invoiceSenders(@TenantId() tenantId: string, @Param('id') id: string, @CurrentUser() user: any) {
    return this.ordersService.invoiceSenders(tenantId, id, user);
  }

  @Post(':id/send-invoice-email')
  @ApiOperation({ summary: 'Send the invoice to the customer via email' })
  @ApiResponse({ status: 200, description: 'Invoice email sent successfully' })
  sendInvoiceEmail(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() sendEmailDto: SendInvoiceEmailDto,
  ) {
    return this.ordersService.sendInvoiceEmail(tenantId, id, sendEmailDto, user);
  }

  @Post('upload-proof')
  @ApiOperation({ summary: 'Upload payment proof receipt/screenshot' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 }, // 25MB
    }),
  )
  async uploadProof(@UploadedFile() file: any) {
    if (!file || !file.buffer) {
      throw new BadRequestException('لم يتم استلام ملف إثبات الدفع');
    }

    const origName = sanitizeUploadedFileName(file.originalname);
    const ext = path.extname(origName) || path.extname(file.originalname) || '.png';
    const safeName = `proof_${Date.now()}_${uuidv4()}${ext}`;

    await fileStore().write(`proofs/${safeName}`, file.buffer);
    const proofUrl = `/api/orders/proof/${safeName}`;

    return {
      url: proofUrl,
      filename: origName,
      stored_name: safeName,
    };
  }

  @Get('proof/:filename')
  @ApiOperation({ summary: 'Serve payment proof file' })
  async serveProof(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('filename') filename: string,
    @Res() res: Response,
  ) {
    const safeName = path.basename(filename);
    await this.ordersService.assertProofIsVisible(tenantId, safeName, user);
    await sendStored(res, `proofs/${safeName}`, {}, 'ملف إثبات الدفع غير موجود');
  }

  @Post('bulk-import-historical')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'Bulk import legacy/historical orders from Excel file (Admin & Supervisor only)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 }, // 25MB
    }),
  )
  async bulkImportHistorical(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @UploadedFile() file: any,
    @Body('domain_id') domainId?: string,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('الرجاء رفع ملف إكسيل صالح (.xlsx)');
    }

    return this.ordersService.bulkImportHistorical(tenantId, user, file.buffer, domainId);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Delete an order (Admin only)' })
  @ApiResponse({ status: 200, description: 'Order deleted successfully' })
  async remove(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') id: string,
  ) {
    await this.ordersService.remove(tenantId, id, user);
    return { success: true, message: 'تم حذف الطلب بنجاح' };
  }
}
