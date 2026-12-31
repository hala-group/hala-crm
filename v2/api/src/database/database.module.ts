import { DynamicModule, Global, Inject, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Database } from './database';
import { EntityClass } from './entity';

export const getRepositoryToken = (entity: EntityClass<any>): string => `${entity.name}Repository`;
export const InjectRepository = (entity: EntityClass<any>) => Inject(getRepositoryToken(entity));

@Global()
@Module({})
export class DatabaseModule {
  static forRoot(): DynamicModule {
    return {
      module: DatabaseModule,
      imports: [
        MongooseModule.forRootAsync({
          inject: [ConfigService],
          useFactory: (config: ConfigService) => ({
            uri: config.getOrThrow<string>('database.uri'),
            ignoreUndefined: true,
            autoIndex: false,
            autoCreate: false,
          }),
        }),
      ],
      providers: [
        {
          provide: Database,
          inject: [getConnectionToken()],
          useFactory: async (connection: Connection) => {
            const database = new Database(connection);
            await database.prepare();
            return database;
          },
        },
      ],
      exports: [Database],
    };
  }

  static forFeature(entities: EntityClass<any>[]): DynamicModule {
    const providers = entities.map((entity) => ({
      provide: getRepositoryToken(entity),
      inject: [Database],
      useFactory: (database: Database) => database.repository(entity),
    }));
    return { module: RepositoriesModule, providers, exports: providers.map(({ provide }) => provide) };
  }
}

@Module({})
export class RepositoriesModule {}
