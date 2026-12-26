import { hash, argon2id } from 'argon2';
import { type Model } from 'mongoose';
import { PERMISSIONS, SYSTEM_ROLE_KEYS, SYSTEM_ROLES } from '@hala/shared';
import { runInTenant } from '../../common/tenant-context.js';
import { type TenantRecord } from './tenant.schema.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type UserRecord } from '../users/user.schema.js';

export interface BootstrapInput { slug: string; name: string; ownerEmail: string; ownerPassword: string }
export interface BootstrapModels { tenants: Model<TenantRecord>; roles: Model<RoleRecord>; users: Model<UserRecord> }

/** Owners and admins hold every permission by definition, so a release that adds one must reach tenants that already exist. */
export async function completeFullAccessRoles(roles: Model<RoleRecord>): Promise<number> {
  // The native collection skips the tenant plugin on purpose: this startup step covers every tenant.
  const result = await roles.collection.updateMany(
    { isSystem: true, key: { $in: ['owner', 'admin'] }, permissions: { $not: { $all: [...PERMISSIONS] } } },
    { $addToSet: { permissions: { $each: [...PERMISSIONS] } }, $set: { updatedAt: new Date() } });
  return result.modifiedCount;
}

/** System roles cannot be edited, so existing supervisors and agents receive the individuals permissions of their default role here. */
export async function addIndividualPermissions(roles: Model<RoleRecord>): Promise<number> {
  let updated = 0;
  for (const key of ['supervisor', 'agent'] as const) {
    const permissions = SYSTEM_ROLES[key].filter(permission => permission.startsWith('individuals:'));
    // The native collection skips the tenant plugin on purpose, as above.
    const result = await roles.collection.updateMany({ isSystem: true, key, permissions: { $not: { $all: permissions } } },
      { $addToSet: { permissions: { $each: permissions } }, $set: { updatedAt: new Date() } });
    updated += result.modifiedCount;
  }
  return updated;
}

export async function bootstrapTenant(models: BootstrapModels, input: BootstrapInput): Promise<string> {
  let tenant = await models.tenants.findOne({ slug: input.slug });
  if (!tenant) tenant = await models.tenants.create({ slug: input.slug, name: input.name });
  const tenantId = tenant._id.toString();
  await runInTenant(tenantId, async () => {
    for (const key of SYSTEM_ROLE_KEYS) {
      let role = await models.roles.findOne({ key });
      if (!role) {
        role = await models.roles.create({ tenantId: tenant._id, key, name: key, isSystem: true, permissions: [...SYSTEM_ROLES[key]] });
      } else {
        role.permissions = [...SYSTEM_ROLES[key]];
        await role.save();
      }
    }
    const ownerRole = await models.roles.findOne({ key: 'owner' });
    if (!ownerRole) throw new Error('Owner role seed failed');
    const existing = await models.users.findOne({ email: input.ownerEmail });
    if (!existing) {
      await models.users.create({
        tenantId: tenant._id,
        email: input.ownerEmail,
        name: 'Owner', roleId: ownerRole._id, status: 'active',
        passwordHash: await hash(input.ownerPassword, { type: argon2id })
      });
    }
  });
  return tenantId;
}
