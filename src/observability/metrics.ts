interface MetricsData {
  totalRequests: number;
  requestsByMethod: Record<string, number>;
  statusCodes: Record<string, number>;
  activeRequests: number;
  totalErrors: number;
  otpSendAttempts: number;
  otpVerifyFailures: number;
}

const metrics: MetricsData = {
  totalRequests: 0,
  requestsByMethod: {},
  statusCodes: {},
  activeRequests: 0,
  totalErrors: 0,
  otpSendAttempts: 0,
  otpVerifyFailures: 0
};

export class MetricsService {
  public static incrementRequest(method: string): void {
    metrics.totalRequests++;
    metrics.activeRequests++;
    metrics.requestsByMethod[method] = (metrics.requestsByMethod[method] || 0) + 1;
  }

  public static decrementActiveRequest(statusCode: number): void {
    metrics.activeRequests = Math.max(0, metrics.activeRequests - 1);
    const codeKey = `${statusCode}`;
    metrics.statusCodes[codeKey] = (metrics.statusCodes[codeKey] || 0) + 1;
    if (statusCode >= 400) {
      metrics.totalErrors++;
    }
  }

  public static recordOtpSend(): void {
    metrics.otpSendAttempts++;
  }

  public static recordOtpFailure(): void {
    metrics.otpVerifyFailures++;
  }

  public static getMetrics(): MetricsData & { uptimeSeconds: number } {
    return {
      ...metrics,
      uptimeSeconds: Math.floor(process.uptime())
    };
  }
}

