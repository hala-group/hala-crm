import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { NotificationsService } from '../notifications/notifications.service';
import type { SessionUser } from '../session/session.service';
import { User, UserRole } from '../users/entities/user.entity';
import type { CreateTaskDto, TaskListDto, UpdateTaskDto } from './dto/task.dto';
import { isGiven, Task } from './entities/task.entity';

const DONE_SHOWN = 100;

export interface TaskView extends Pick<Task, 'id' | 'title' | 'notes' | 'due_at' | 'is_all_day' | 'is_done' | 'done_at' | 'is_from_google' | 'user_id'> {
  user_name: string | null;
  /** Who gave it, when that is not the employee. */
  given_by: string | null;
  /** Whether the reader may change more than `is_done`. */
  can_edit: boolean;
}

@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly notifications: NotificationsService,
    private readonly auditLog: AuditLogService,
  ) {}

  async findAll(tenant_id: string, user: SessionUser, { view, status }: TaskListDto): Promise<TaskView[]> {
    const is_done = status === 'done';
    const tasks = await this.tasks.find({
      where: { tenant_id, is_done, ...(view === 'mine' ? { user_id: user.id } : { created_by: user.id }) },
      relations: { user: true, creator: true },
      order: is_done ? { done_at: 'DESC' } : { due_at: 'ASC' },
      ...(is_done ? { take: DONE_SHOWN } : {}),
    });
    return tasks.filter((task) => view === 'mine' || isGiven(task)).map((task) => this.view(task, user.id));
  }

  async create(tenant_id: string, user: SessionUser, dto: CreateTaskDto): Promise<TaskView> {
    const user_id = dto.user_id ?? user.id;
    await this.assertAssignable(tenant_id, user, user_id);
    const task = await this.tasks.save(this.tasks.create({
      tenant_id, user_id, created_by: user.id, title: dto.title, notes: dto.notes || null, ...this.due(dto.due_at, dto.is_all_day),
    }));
    if (isGiven(task)) this.announce(tenant_id, user, task);
    return this.load(tenant_id, user.id, task.id);
  }

  async update(tenant_id: string, user: SessionUser, id: string, dto: UpdateTaskDto): Promise<TaskView> {
    const task = await this.visible(tenant_id, user.id, id);
    const { is_done, ...rest } = dto;
    if (Object.values(rest).some((value) => value !== undefined) && !this.mayEdit(task, user.id))
      throw new ForbiddenException('هذه المهمة من شخص آخر. يمكنك فقط تحديد إنجازها.');
    const changes: Partial<Task> = {};
    if (dto.title !== undefined) changes.title = dto.title;
    if (dto.notes !== undefined) changes.notes = dto.notes || null;
    if (dto.due_at !== undefined || dto.is_all_day !== undefined)
      Object.assign(changes, this.due(dto.due_at === undefined ? task.due_at?.toISOString() : dto.due_at, dto.is_all_day ?? task.is_all_day));
    const isMoved = dto.user_id !== undefined && dto.user_id !== task.user_id;
    if (isMoved) {
      await this.assertAssignable(tenant_id, user, dto.user_id!);
      changes.user_id = dto.user_id;
      // Its maker may have been deleted.
      changes.created_by = user.id;
    }
    if (is_done !== undefined && is_done !== task.is_done) Object.assign(changes, { is_done, done_at: is_done ? new Date() : null });
    if (Object.keys(changes).length) await this.tasks.update({ id, tenant_id }, changes);
    if (isMoved && dto.user_id !== user.id) this.announce(tenant_id, user, { ...task, ...changes });
    return this.load(tenant_id, user.id, id);
  }

  async remove(tenant_id: string, user: SessionUser, id: string): Promise<{ deleted: true }> {
    const task = await this.visible(tenant_id, user.id, id);
    if (!this.mayEdit(task, user.id)) throw new ForbiddenException('هذه المهمة من شخص آخر، وهو من يستطيع حذفها.');
    await this.tasks.delete({ id, tenant_id });
    if (isGiven(task)) this.record(tenant_id, user, task, AuditLogAction.DELETE, 'حذف مهمة مسندة');
    return { deleted: true };
  }

  private mayEdit = (task: Task, userId: string) => (task.created_by ?? task.user_id) === userId;

  private async visible(tenant_id: string, userId: string, id: string): Promise<Task> {
    const task = await this.tasks.findOne({
      where: { id, tenant_id, or: [{ user_id: userId }, { created_by: userId }] },
      relations: { user: true, creator: true },
    });
    if (!task) throw new NotFoundException('المهمة غير موجودة');
    return task;
  }

  private async load(tenant_id: string, userId: string, id: string): Promise<TaskView> {
    return this.view(await this.visible(tenant_id, userId, id), userId);
  }

  private view(task: Task, userId: string): TaskView {
    const { id, title, notes, due_at, is_all_day, is_done, done_at, is_from_google, user_id } = task;
    return {
      id, title, notes, due_at, is_all_day, is_done, done_at, is_from_google, user_id,
      user_name: task.user?.name ?? null,
      given_by: isGiven(task) ? (task.creator?.name ?? null) : null,
      can_edit: this.mayEdit(task, userId),
    };
  }

  private due(value: string | null | undefined, isAllDay = false): Pick<Task, 'due_at' | 'is_all_day'> {
    if (!value) return { due_at: null, is_all_day: false };
    if (isAllDay) return { due_at: new Date(`${value.slice(0, 10)}T00:00:00Z`), is_all_day: true };
    const due_at = new Date(value);
    // Google keeps whole seconds.
    due_at.setUTCMilliseconds(0);
    return { due_at, is_all_day: false };
  }

  private async assertAssignable(tenant_id: string, user: SessionUser, userId: string): Promise<void> {
    if (userId === user.id) return;
    const isManager = user.role === UserRole.ADMIN || user.role === UserRole.SALES_SUPERVISOR;
    if (!isManager) throw new ForbiddenException('يمكنك إضافة المهام لنفسك فقط');
    const target = await this.users.findOne({ where: { id: userId, tenant_id, is_active: true } });
    if (!target) throw new BadRequestException('الموظف غير موجود أو غير نشط');
    if (user.role === UserRole.SALES_SUPERVISOR && target.supervisor_id !== user.id)
      throw new ForbiddenException('يمكنك إسناد المهام لأعضاء فريقك فقط');
  }

  private announce(tenant_id: string, user: SessionUser, task: Task): void {
    void this.notifications.create(tenant_id, {
      user_id: task.user_id, title: 'مهمة جديدة', description: task.title, reference_type: 'task', reference_id: task.id,
    }).catch(() => undefined);
    this.record(tenant_id, user, task, AuditLogAction.ASSIGN, 'إسناد مهمة');
  }

  private record(tenant_id: string, user: SessionUser, task: Task, action: AuditLogAction, what: string): void {
    void this.auditLog.log(tenant_id, {
      user_id: user.id, module: 'tasks', action, entity_type: 'task', entity_id: task.id, entity_name: task.title,
      description: what, new_values: { user_id: task.user_id },
    });
  }
}
