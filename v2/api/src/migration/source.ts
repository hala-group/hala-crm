import type { mongo } from 'mongoose';

type Filter = mongo.Filter<mongo.Document>;

export type Old = Record<string, any>;

/** The database of the current system. Nothing here can change it. */
export class Source {
  constructor(private readonly db: mongo.Db) {}

  read(collection: string, filter: Filter = {}, fields?: string[]): AsyncIterable<Old> {
    return this.db.collection(collection).find(filter, {
      sort: { _id: 1 },
      ...(fields && { projection: Object.fromEntries(fields.map((field) => [field, 1])) }),
    });
  }

  async all(collection: string, filter: Filter = {}, fields?: string[]): Promise<Old[]> {
    const found: Old[] = [];
    for await (const record of this.read(collection, filter, fields)) found.push(record);
    return found;
  }

  count(collection: string, filter: Filter = {}): Promise<number> {
    return this.db.collection(collection).countDocuments(filter);
  }

  ids(collection: string, field: string, filter: Filter): Promise<unknown[]> {
    return this.db.collection(collection).distinct(field, filter);
  }
}
