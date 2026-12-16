import type { Request, Response } from 'express';
import { createApp } from './app';
import { env } from './config/env';
import { DatabaseConnection } from './config/database';
import { seedSaasPlans } from './database/seed';

const app = createApp();
let initPromise: Promise<void> | null = null;

const ensureInitialized = async (): Promise<void> => {
  if (!initPromise) {
    initPromise = (async () => {
      await DatabaseConnection.connect(env.MONGODB_URI);
      await seedSaasPlans();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
};

export default async function handler(req: Request, res: Response) {
  await ensureInitialized();
  return app(req, res);
}
