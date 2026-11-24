import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { ResponseUtil } from '../../shared/utils/response';
import { MetricsService } from '../../observability/metrics';
import { DatabaseConnection } from '../../config/database';

export class HealthController {
  public static async getHealth(_req: Request, res: Response): Promise<void> {
    const isDbConnected = DatabaseConnection.isReady();
    ResponseUtil.success(
      res,
      {
        status: isDbConnected ? 'HEALTHY' : 'DEGRADED',
        database: isDbConnected ? 'CONNECTED' : 'DISCONNECTED',
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString()
      },
      'Platform health check'
    );
  }

  public static async getLive(_req: Request, res: Response): Promise<void> {
    // Liveness confirms the node.js process is responsive
    ResponseUtil.success(
      res,
      {
        status: 'UP',
        timestamp: new Date().toISOString()
      },
      'Process is live'
    );
  }

  public static async getReady(_req: Request, res: Response): Promise<void> {
    // Readiness confirms external dependencies (MongoDB) are ready to accept traffic
    const isDbReady = DatabaseConnection.isReady();
    if (!isDbReady) {
      ResponseUtil.error(
        res,
        'Service is not ready. Database connection not established.',
        503,
        'DATABASE_ERROR' as any,
        { databaseState: mongoose.connection.readyState }
      );
      return;
    }

    ResponseUtil.success(
      res,
      {
        status: 'READY',
        database: 'CONNECTED',
        metrics: MetricsService.getMetrics(),
        timestamp: new Date().toISOString()
      },
      'Service is ready to handle traffic'
    );
  }
}

