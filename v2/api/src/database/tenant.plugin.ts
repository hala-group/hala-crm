import { Aggregate, PipelineStage, Query, Schema, Types } from 'mongoose';
import type { DomainRule } from './entity';
import { currentScope, DomainGrant } from './scope';

const queryMethods = [
  'find', 'findOne', 'countDocuments', 'distinct', 'updateOne', 'updateMany',
  'deleteOne', 'deleteMany', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'replaceOne',
] as const;

const objectId = (id: string) => new Types.ObjectId(id);

function tenantCondition(): { tenant_id: Types.ObjectId } | null {
  const scope = currentScope();
  if (scope === 'system') return null;
  if (!scope) throw new Error('A query on company data must run inside runAsTenant or runAsSystem');
  return { tenant_id: objectId(scope.tenantId) };
}

function domainCondition(rule: DomainRule, grants: DomainGrant[]): Record<string, unknown> {
  const { account } = rule;
  const whole = grants.filter(({ accountIds }) => !account || !accountIds);
  const conditions: Record<string, unknown>[] = [
    { [rule.domain]: { $in: whole.map(({ domainId }) => objectId(domainId)) } },
  ];
  for (const { domainId, accountIds } of grants)
    if (account && accountIds)
      conditions.push({ [rule.domain]: objectId(domainId), [account]: { $in: accountIds.map(objectId) } });
  if (rule.optional) conditions.push({ [rule.domain]: null });
  return { $or: conditions };
}

/** Adds the current company, and the domains of the current user, to every query. */
export function tenantPlugin(schema: Schema, { domains }: { domains?: DomainRule } = {}): void {
  if (!schema.path('tenant_id')) return;

  const conditions = (): Record<string, unknown>[] => {
    const tenant = tenantCondition();
    const scope = currentScope();
    const grants = scope && scope !== 'system' ? scope.grants : null;
    return [...(tenant ? [tenant] : []), ...(domains && grants ? [domainCondition(domains, grants)] : [])];
  };

  schema.pre([...queryMethods], function (this: Query<unknown, unknown>) {
    const list = conditions();
    if (list.length) this.and(list);
  });
  schema.pre('aggregate', function (this: Aggregate<unknown>) {
    const list = conditions();
    if (list.length) this.pipeline().unshift({ $match: { $and: list } } as PipelineStage);
  });
  // These cannot be limited to one company.
  schema.pre('estimatedDocumentCount', function () {
    throw new Error('Use a count that is limited to one company');
  });
  schema.pre('bulkWrite', function () {
    throw new Error('bulkWrite is not limited to one company');
  });
  schema.pre('validate', function () {
    const condition = tenantCondition();
    if (condition && String(this.get('tenant_id')) !== String(condition.tenant_id))
      throw new Error('The record belongs to another company');
  });
}
