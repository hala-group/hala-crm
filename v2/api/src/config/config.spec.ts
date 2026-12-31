import databaseConfig from './database.config';
import jwtConfig from './jwt.config';

describe('startup configuration', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['', 'super-secret-jwt-key'])('refuses a missing or short JWT secret (%s)', (secret) => {
    vi.stubEnv('JWT_SECRET', secret);
    expect(() => jwtConfig()).toThrow('JWT_SECRET');
  });

  it.each(['mongodb://localhost/orca_crm', 'mongodb+srv://user:secret@host.test/Orca?retryWrites=true'])(
    'refuses an Orca database (%s)',
    (uri) => {
      vi.stubEnv('MONGO_URI', uri);
      expect(() => databaseConfig()).toThrow('Orca');
    },
  );

  it.each(['mongodb://localhost', 'mongodb://localhost/?replicaSet=rs0', 'mysql://localhost/hala'])(
    'refuses an address without a MongoDB database (%s)',
    (uri) => {
      vi.stubEnv('MONGO_URI', uri);
      expect(() => databaseConfig()).toThrow('MONGO_URI');
    },
  );

  it.each(['hala_crm', 'hala-crm'])('refuses the database of the current Hala system (%s)', (name) => {
    vi.stubEnv('MONGO_URI', `mongodb+srv://user:secret@host.test/${name}?retryWrites=true`);
    expect(() => databaseConfig()).toThrow('current Hala system');
  });

  it('accepts a database of its own', () => {
    vi.stubEnv('MONGO_URI', 'mongodb://localhost:27017/hala_crm_v2?replicaSet=rs0');
    expect(databaseConfig().uri).toContain('hala_crm_v2');
  });
});
