import { env } from 'cloudflare:workers';
import { createService } from './domain';

export function getService() {
  if (!env.DB) throw new Error('D1 binding DB is unavailable.');
  const {JARVIS, JARVIS_LIMIT} = env as Cloudflare.Env & { JARVIS?: Fetcher; JARVIS_LIMIT?: RateLimit };
  return createService({ db: env.DB, jarvis: JARVIS, jarvisLimit: JARVIS_LIMIT,
    bucket: env.BUCKET, accessInitialAdminEmail: env.ACCESS_INITIAL_ADMIN_EMAIL });
}
