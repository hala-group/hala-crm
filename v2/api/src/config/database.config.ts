import { registerAs } from '@nestjs/config';

export default registerAs('database', () => {
  const uri =
    process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hala_crm_v2?replicaSet=rs0&directConnection=true';
  const name = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(uri)?.[1];
  if (!name) throw new Error('MONGO_URI must be a MongoDB address that names a database');
  // This code began as a copy of Orca CRM and must never touch its data.
  if (/^orca/i.test(name)) {
    throw new Error('MONGO_URI points to an Orca database. Hala CRM needs its own database.');
  }
  // The system that v2 replaces: "hala-crm" on Atlas, "hala_crm" in its examples. Its collections have the same names and another shape.
  if (/^hala[-_]crm$/i.test(name)) {
    throw new Error('MONGO_URI points to the database of the current Hala system. v2 needs its own, such as hala_crm_v2.');
  }
  return { uri };
});
