// Initialise the durable_streams schema (from the Neon Durable Streams docs, "Initialize the database").
// Run: pnpm ds:migrate   (loads .env)
import { Pool } from 'pg';
import { migrate } from '@neon/durable-streams/migrations';
import { createS3ChunkStorage } from '@neon/durable-streams/s3';

for (const name of ['DATABASE_URL_UNPOOLED', 'NEON_BRANCH_ID', 'AWS_ENDPOINT_URL_S3', 'AWS_REGION']) {
  if (!process.env[name]) throw new Error(`Missing initialization configuration: ${name}`);
}
const databaseUrl = new URL(process.env.DATABASE_URL_UNPOOLED);
databaseUrl.searchParams.set('sslmode', 'verify-full');
const pool = new Pool({ connectionString: databaseUrl.href, max: 1 });
const objects = createS3ChunkStorage({
  endpoint: process.env.AWS_ENDPOINT_URL_S3,
  region: process.env.AWS_REGION,
  bucket: 'durable-streams',
});
try {
  await migrate(pool, {
    schema: 'durable_streams',
    environmentId: process.env.NEON_BRANCH_ID,
    storageIdentity: objects.identity,
  });
  console.log('Durable Streams initialized');
} finally {
  objects.close();
  await pool.end();
}
