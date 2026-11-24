import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { beforeAll, afterAll } from 'vitest';
import { DatabaseConnection } from '../src/config/database';
import { seedSaasPlans } from '../src/database/seed';

let replSet: MongoMemoryReplSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1 }
  });
  const uri = replSet.getUri();
  await DatabaseConnection.connect(uri);
  await seedSaasPlans();
});

afterAll(async () => {
  await DatabaseConnection.disconnect();
  if (replSet) {
    await replSet.stop();
  }
});
