import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryModule, DiscoveryService } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Database } from '../../src/database';
import { User } from '../../src/modules/users/entities/user.entity';
import { fixtures, testUri } from './database';

export interface Route {
  method: string;
  path: string;
}

/** Starts the whole application on an empty database of its own. */
export async function startTestApp() {
  process.env.JWT_SECRET = 'test-secret-that-is-longer-than-32-characters';
  process.env.MONGO_URI = testUri();
  process.env.UPLOAD_DIR = path.join(tmpdir(), 'hala-crm-tests');
  // Imported late, so that it reads the settings above.
  const { AppModule } = await import('../../src/app.module');
  const module = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] }).compile();
  const app: INestApplication = module.createNestApplication({ logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  const database = app.get(Database);

  const authorization = (user: User) => ({ authorization: `Bearer ${jwt.sign({ sub: user.id, tenantId: user.tenant_id, role: user.role })}` });

  return {
    app,
    authorization,
    url,
    database,
    db: fixtures(database),
    routes: routesOf(app),
    /** Sends a request, signed in as `user` when there is one. */
    async request(method: string, path: string, user?: User, body?: unknown, extraHeaders: Record<string, string> = {}) {
      const isForm = body instanceof FormData;
      const response = await fetch(url + path, {
        method,
        headers: {
          ...extraHeaders,
          ...(user ? authorization(user) : {}),
          ...(body && !isForm ? { 'content-type': 'application/json' } : {}),
        },
        body: isForm ? body : body ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      const isJson = response.headers.get('content-type')?.includes('json');
      return { status: response.status, text, body: isJson ? JSON.parse(text) : undefined };
    },
    async close() {
      await app.get<Connection>(getConnectionToken()).dropDatabase();
      await app.close();
    },
  };
}

function routesOf(app: INestApplication): Route[] {
  const routes: Route[] = [];
  for (const { instance, metatype } of app.get(DiscoveryService).getControllers()) {
    const bases = [Reflect.getMetadata(PATH_METADATA, metatype!)].flat();
    for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(instance))) {
      const handler = instance[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) continue;
      for (const base of bases)
        for (const part of [Reflect.getMetadata(PATH_METADATA, handler)].flat())
          routes.push({
            method: RequestMethod[method],
            path: `/${[base, part].map((s) => s.replace(/^\/|\/$/g, '')).filter(Boolean).join('/')}`,
          });
    }
  }
  return routes;
}
