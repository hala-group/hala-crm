import type { UserRole } from '../users/entities/user.entity';
import type { DriveAccess, DriveGrant, DriveItem, DriveLevel } from './entities/drive.entities';

const RANK: Record<DriveLevel, number> = { view: 1, edit: 2, manage: 3 };
export type Folder = Pick<DriveItem, 'id' | 'drive_id' | 'parent_id' | 'name'>;
export interface Viewer {
  id: string;
  role: string;
}

/** Whether `level` is enough for what needs `wanted`. */
export const allows = (level: DriveLevel | null, wanted: DriveLevel) => level !== null && RANK[level] >= RANK[wanted];
export const lower = (a: DriveLevel | null, b: DriveLevel | null) => (a && b ? (RANK[a] < RANK[b] ? a : b) : null);
export const isAdmin = ({ role }: Viewer) => role.toLowerCase() === 'admin';

/** The folders of the Drive and who may do what in them, for one user. The only place that decides this. */
export class DriveTree {
  private readonly folders: Map<string, Folder>;
  private readonly grants: Map<string, DriveGrant[]>;
  private readonly levels = new Map<string, DriveLevel | null>();

  constructor(folders: Folder[], access: DriveAccess[], private readonly viewer: Viewer) {
    this.folders = new Map(folders.map((folder) => [folder.drive_id, folder]));
    this.grants = new Map(access.map(({ drive_id, grants }) => [drive_id, grants]));
  }

  folder(id: string | null): Folder | undefined {
    return id ? this.folders.get(id) : undefined;
  }

  /** From the top down to the folder itself. */
  pathTo(id: string | null): Folder[] {
    const path: Folder[] = [];
    const seen = new Set<string>();
    for (let folder = this.folder(id); folder && !seen.has(folder.drive_id); folder = this.folder(folder.parent_id)) {
      seen.add(folder.drive_id);
      path.unshift(folder);
    }
    return path;
  }

  /** The folder whose own access counts for this one: itself or the nearest one above. */
  decidingFolder(id: string | null): Folder | undefined {
    return this.pathTo(id).findLast(({ drive_id }) => this.grants.has(drive_id));
  }

  grantsOf(id: string): DriveGrant[] {
    return this.grants.get(id) ?? [];
  }

  /** What the user may do with the contents of a folder. Null: not even see it. */
  levelIn(id: string | null): DriveLevel | null {
    if (isAdmin(this.viewer)) return 'manage';
    if (!id) return null;
    if (!this.levels.has(id)) {
      const deciding = this.decidingFolder(id);
      const own = (deciding ? this.grantsOf(deciding.drive_id) : [])
        .filter(({ user_id, role }) => (user_id ? user_id === this.viewer.id : role === (this.viewer.role.toLowerCase() as UserRole)))
        .map(({ level }) => level);
      this.levels.set(id, own.sort((a, b) => RANK[b] - RANK[a])[0] ?? null);
    }
    return this.levels.get(id)!;
  }

  /** What the user may do with the thing itself. A folder that was given is not itself part of what was given. */
  levelOf(item: Pick<DriveItem, 'drive_id' | 'parent_id' | 'is_folder'>): DriveLevel | null {
    const around = this.levelIn(item.parent_id);
    if (!item.is_folder) return around;
    const inside = this.levelIn(item.drive_id);
    return inside && (lower(inside, around) ?? 'view');
  }

  visible(): Folder[] {
    return [...this.folders.values()].filter(({ drive_id }) => this.levelIn(drive_id));
  }

  /** The folders at which an employee starts: visible ones in a folder that is not. */
  entries(): Folder[] {
    return this.visible().filter(({ parent_id }) => !this.folder(parent_id) || !this.levelIn(parent_id));
  }

  /** The folder and all below it. */
  below(id: string): Folder[] {
    const children = Map.groupBy(this.folders.values(), ({ parent_id }) => parent_id);
    const found = new Map<string, Folder>();
    const open = [this.folder(id)].filter((folder) => folder !== undefined);
    for (let folder = open.pop(); folder; folder = open.pop()) {
      if (found.has(folder.drive_id)) continue;
      found.set(folder.drive_id, folder);
      open.push(...(children.get(folder.drive_id) ?? []));
    }
    return [...found.values()];
  }
}
