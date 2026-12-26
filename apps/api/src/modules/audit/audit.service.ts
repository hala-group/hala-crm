import { InjectModel } from '@nestjs/mongoose';
import { Injectable } from '@nestjs/common';
import { accessibleBy } from '@casl/mongoose';
import { type Model, Types } from 'mongoose';
import { auditListQuerySchema, type AuditCategory } from '@hala/shared';
import { type Principal } from '../../common/auth.types.js';
import { currentRequestMeta, currentTenantId } from '../../common/tenant-context.js';
import { type AuditRecord } from './audit.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type WhatsAppAccountRecord } from '../whatsapp-accounts/account.schema.js';

const PAGE_SIZE = 50;
const categoryPatterns: Record<AuditCategory, RegExp> = {
  permissions: /^(user|role|account\.member)\./,
  assignments: /^(conversation\.assign|contact\.owner\.|(company|individual)\.(assign|unassign)|followup\.)/,
  data: /^((company|individual)\.(import|delete)|report\.|contact\.(company|individual)|contacts:|conversations:|call\.handling)/,
  accounts: /^(account\.(?!member\.)|email\.mailbox)/,
  messages: /^(message\.|email\.(message|review|contact))/,
  sessions: /^(auth\.|user\.accept_invite)/
};

@Injectable()
export class AuditService {
  constructor(
    @InjectModel('AuditLog') private readonly audits: Model<AuditRecord>,
    @InjectModel('User') private readonly users: Model<UserRecord>,
    @InjectModel('Role') private readonly roles: Model<RoleRecord>,
    @InjectModel('WhatsAppAccount') private readonly accounts: Model<WhatsAppAccountRecord>
  ) {}

  async record(actorUserId: string, action: string, resourceType: string, resourceId: string, meta?: Record<string, unknown>): Promise<void> {
    await this.audits.create({
      tenantId: new Types.ObjectId(currentTenantId()),
      actorUserId: new Types.ObjectId(actorUserId),
      action, resourceType, resourceId, meta, ...currentRequestMeta(), at: new Date()
    });
  }

  async list(principal: Principal, raw: unknown = {}) {
    const query = auditListQuerySchema.parse(raw);
    const conditions: Record<string, unknown>[] = [accessibleBy(principal.ability).ofType('AuditLog') as Record<string, unknown>];
    if (query.category) conditions.push({ action: categoryPatterns[query.category] });
    if (query.cursor) {
      const [stamp, id] = query.cursor.split('_');
      const at = new Date(Number(stamp));
      conditions.push({ $or: [{ at: { $lt: at } }, { at, _id: { $lt: new Types.ObjectId(id) } }] });
    }
    const found = await this.audits.find({ $and: conditions }).sort({ at: -1, _id: -1 }).limit(PAGE_SIZE + 1).lean();
    const rows = found.slice(0, PAGE_SIZE);
    const last = rows.at(-1);
    const nextCursor = found.length > PAGE_SIZE && last ? `${last.at.getTime()}_${last._id.toString()}` : null;
    const userIds = new Set<string>();
    const accountIds = new Set<string>();
    const roleIds = new Set<string>();
    for (const row of rows) {
      userIds.add(row.actorUserId.toString());
      if (row.resourceType === 'User') userIds.add(row.resourceId);
      if (row.resourceType === 'WhatsAppAccount') accountIds.add(row.resourceId);
      if (row.resourceType === 'Role') roleIds.add(row.resourceId);
      const affectedUserId = row.meta?.['affectedUserId'];
      if (typeof affectedUserId === 'string' && Types.ObjectId.isValid(affectedUserId)) userIds.add(affectedUserId);
    }
    const [users, accounts, roles] = await Promise.all([
      this.users.find({ $and: [
        { _id: { $in: [...userIds].filter(id => Types.ObjectId.isValid(id)).map(id => new Types.ObjectId(id)) } },
        accessibleBy(principal.ability, 'read').ofType('User')
      ] })
        .select('_id name').lean(),
      this.accounts.find({ $and: [
        { _id: { $in: [...accountIds].filter(id => Types.ObjectId.isValid(id)).map(id => new Types.ObjectId(id)) } },
        accessibleBy(principal.ability, 'read').ofType('WhatsAppAccount')
      ] })
        .select('_id label').lean(),
      this.roles.find({ $and: [
        { _id: { $in: [...roleIds].filter(id => Types.ObjectId.isValid(id)).map(id => new Types.ObjectId(id)) } },
        accessibleBy(principal.ability, 'read').ofType('Role')
      ] })
        .select('_id name').lean()
    ]);
    const userNames = new Map(users.map(user => [user._id.toString(), user.name]));
    const accountNames = new Map(accounts.map(account => [account._id.toString(), account.label]));
    const roleNames = new Map(roles.map(role => [role._id.toString(), role.name]));
    const items = rows.map(row => {
      const affectedUserId = row.resourceType === 'User' ? row.resourceId :
        typeof row.meta?.['affectedUserId'] === 'string' ? row.meta['affectedUserId'] : undefined;
      const before = row.meta?.['before'] as Record<string, unknown> | undefined;
      const priorName = before && typeof before === 'object' && 'name' in before && typeof before['name'] === 'string'
        ? before['name'] : undefined;
      const priorLabel = before && typeof before['label'] === 'string' ? before['label'] : undefined;
      const affectedName = affectedUserId ? userNames.get(affectedUserId) ?? priorName ?? affectedUserId :
        row.resourceType === 'Role' ? roleNames.get(row.resourceId) ?? priorName ?? row.resourceId :
          row.resourceType === 'WhatsAppAccount' ? accountNames.get(row.resourceId) ?? priorLabel ?? row.resourceId : row.resourceId;
      return { ...row, actorName: userNames.get(row.actorUserId.toString()) ?? row.actorUserId.toString(), affectedName };
    });
    return { items, nextCursor };
  }
}
