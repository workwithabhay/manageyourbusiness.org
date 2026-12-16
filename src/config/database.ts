import mongoose from 'mongoose';
import { env } from './env';
import { logger } from '../observability/logger';

export class DatabaseConnection {
  private static isConnected = false;

  public static async connect(uri: string = env.MONGODB_URI): Promise<typeof mongoose> {
    if (this.isConnected && mongoose.connection.readyState === 1) {
      return mongoose;
    }

    mongoose.connection.on('connected', () => {
      this.isConnected = true;
      logger.info('MongoDB connection established successfully');
    });

    mongoose.connection.on('error', (err) => {
      this.isConnected = false;
      logger.error({ err }, 'MongoDB connection error occurred');
    });

    mongoose.connection.on('disconnected', () => {
      this.isConnected = false;
      logger.warn('MongoDB connection disconnected');
    });

    try {
      const isServerless = process.env.VERCEL === '1';
      const conn = await mongoose.connect(uri, {
        maxPoolSize: isServerless ? 10 : 50,
        minPoolSize: isServerless ? 0 : 5,
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
        autoIndex: env.NODE_ENV !== 'production' // in production, indexes are created via migration/seed
      });
      this.isConnected = true;
      return conn;
    } catch (error) {
      this.isConnected = false;
      logger.error({ error }, 'Failed to connect to MongoDB');
      throw error;
    }
  }

  public static async disconnect(): Promise<void> {
    if (!this.isConnected && mongoose.connection.readyState === 0) {
      return;
    }
    await mongoose.disconnect();
    this.isConnected = false;
    logger.info('MongoDB connection closed gracefully');
  }

  public static isReady(): boolean {
    return mongoose.connection.readyState === 1;
  }
}

