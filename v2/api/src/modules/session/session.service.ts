import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DomainGrant, InjectRepository, Repository } from '../../database';
import { Namespace, Socket } from 'socket.io';
import { DomainMember } from '../domains/entities/domain-member.entity';
import { User, UserRole } from '../users/entities/user.entity';

export interface SessionUser {
  id: string;
  userId: string;
  email: string;
  role: string;
  tenantId: string;
  tenant_id: string;
  /** The domains and numbers this user may work with; null means all of them. */
  grants: DomainGrant[] | null;
}

interface TokenPayload {
  sub?: string;
  tenantId?: string;
}

/** Single source of identity for REST and sockets. Role and status come from the database, not the token. */
@Injectable()
export class SessionService {
  private readonly accessListeners: ((userIds: string[]) => void)[] = [];

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(DomainMember)
    private readonly members: Repository<DomainMember>,
    private readonly jwtService: JwtService,
  ) {}

  async fromPayload(payload: TokenPayload): Promise<SessionUser | null> {
    if (!payload?.sub || !payload.tenantId) return null;
    const user = await this.users.findOne({
      where: { id: payload.sub, tenant_id: payload.tenantId, is_active: true },
    });
    if (!user) return null;
    return {
      id: user.id,
      userId: user.id,
      email: user.email,
      // Any role that is not known, such as one that no longer exists, allows the least.
      role: user.role === UserRole.ADMIN ? UserRole.ADMIN : UserRole.SALES_REP,
      tenantId: user.tenant_id,
      tenant_id: user.tenant_id,
      grants: await this.grantsOf(user),
    };
  }

  /** Requests read the access of a user anew each time; open connections must be told about a change. */
  accessChanged(userIds: string[]): void {
    if (userIds.length) for (const listener of this.accessListeners) listener(userIds);
  }

  /**
   * Keeps the open connections of a gateway in step with the access of their users: a stopped user is
   * disconnected, and `apply` receives the new access of the others.
   */
  watch(server: Namespace, apply?: (client: Socket, user: SessionUser) => void): void {
    // One change at a time, so that an older reading never replaces a newer one.
    let queue = Promise.resolve();
    const refresh = async (userIds: string[]) => {
      for (const client of server.sockets.values()) {
        const { userId, tenantId } = client.data.user;
        if (!userIds.includes(userId)) continue;
        const user = await this.fromPayload({ sub: userId, tenantId }).catch(() => null);
        if (!user) {
          client.disconnect(true);
          continue;
        }
        client.data.user = user;
        apply?.(client, user);
      }
    };
    this.accessListeners.push((userIds) => {
      queue = queue.then(() => refresh(userIds));
    });
  }

  private async grantsOf(user: User): Promise<DomainGrant[] | null> {
    if (user.role === UserRole.ADMIN) return null;
    const members = await this.members.find({ where: { tenant_id: user.tenant_id, user_id: user.id } });
    return members.map((member) => ({
      domainId: member.domain_id,
      accountIds: member.all_accounts ? null : member.account_ids,
    }));
  }

  async fromToken(token: unknown): Promise<SessionUser | null> {
    if (typeof token !== 'string' || !token) return null;
    let payload: TokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<TokenPayload>(token);
    } catch {
      return null;
    }
    return this.fromPayload(payload);
  }

  /** Socket.IO middleware: a connection without a valid token never reaches a gateway. */
  readonly socketMiddleware = (client: Socket, next: (error?: Error) => void): void => {
    this.fromToken(client.handshake.auth?.token)
      .then((user) => {
        if (!user) return next(new Error('Unauthorized'));
        client.data.user = user;
        next();
      })
      .catch(() => next(new Error('Unauthorized')));
  };
}
