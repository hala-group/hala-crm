import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { IsObjectIdPipe } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { SessionUser } from '../session/session.service';
import { CreateTaskDto, TaskListDto, UpdateTaskDto } from './dto/task.dto';
import { TasksService } from './tasks.service';

@ApiTags('Tasks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @ApiOperation({ summary: 'The own tasks, or those that the user gave to others' })
  @ApiResponse({ status: 200, description: 'Open ones by due time, done ones newest first' })
  findAll(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Query() query: TaskListDto) {
    return this.tasks.findAll(tenantId, user, query);
  }

  @Post()
  @ApiOperation({ summary: 'Add a task. Administrators and supervisors can give it to someone else' })
  @ApiResponse({ status: 201, description: 'The task' })
  @ApiResponse({ status: 403, description: 'The employee is not in the team of the user' })
  create(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() dto: CreateTaskDto) {
    return this.tasks.create(tenantId, user, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change a task. Whoever was given one can only change `is_done`' })
  @ApiResponse({ status: 200, description: 'The task' })
  @ApiResponse({ status: 404, description: 'No such task, or one of others' })
  update(
    @TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string, @Body() dto: UpdateTaskDto,
  ) {
    return this.tasks.update(tenantId, user, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a task that the user made' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  remove(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string) {
    return this.tasks.remove(tenantId, user, id);
  }
}
