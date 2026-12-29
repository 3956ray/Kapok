import { env } from 'cloudflare:workers';
import { createService } from './domain';

export function getService() {
  if (!env.DB) throw new Error('D1 binding DB is unavailable.');
  return createService({ db: env.DB, jarvis: (env as Cloudflare.Env & { JARVIS?: Fetcher }).JARVIS, bucket: env.BUCKET, accessInitialAdminEmail: env.ACCESS_INITIAL_ADMIN_EMAIL });
}
