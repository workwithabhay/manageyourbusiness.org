import { describe, it, expect } from 'vitest';
import { NotificationService } from '../../src/modules/notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../../src/modules/notifications/notification.enums';

describe('Unit Tests: Notification Formatting, Sanitization & Policy Rules', () => {
  it('formats integer paise to INR string without floating point drift', () => {
    expect(NotificationService.formatInrFromPaise(0)).toBe('₹0');
    expect(NotificationService.formatInrFromPaise(150000)).toBe('₹1,500');
    expect(NotificationService.formatInrFromPaise(249950)).toBe('₹2,499.50');
    expect(NotificationService.formatInrFromPaise(105)).toBe('₹1.05');
  });

  it('rejects unsafe external, protocol-relative, or javascript actionUrls (open redirect defense)', () => {
    expect(NotificationService.sanitizeActionUrl('/customers')).toBe('/customers');
    expect(NotificationService.sanitizeActionUrl('/payments?tab=history')).toBe('/payments?tab=history');
    expect(NotificationService.sanitizeActionUrl('https://evil.example/phish')).toBeUndefined();
    expect(NotificationService.sanitizeActionUrl('http://evil.example')).toBeUndefined();
    expect(NotificationService.sanitizeActionUrl('//evil.example/steal')).toBeUndefined();
    expect(NotificationService.sanitizeActionUrl('javascript:alert(1)')).toBeUndefined();
    expect(NotificationService.sanitizeActionUrl('data:text/html,hi')).toBeUndefined();
  });

  it('redacts sensitive secrets, OTPs, card/CVV/PIN fields from metadata', () => {
    const clean = NotificationService.sanitizeMetadata({
      customerId: 'cust_1',
      otp: '123456',
      accessToken: 'jwt-secret',
      cvv: '999',
      upiPin: '1111',
      cardNumber: '41111111',
      amountPaise: 50000
    });

    expect(clean).toEqual({
      customerId: 'cust_1',
      amountPaise: 50000
    });
  });

  it('classifies security and critical account alerts as non-suppressible', () => {
    expect(
      NotificationService.isCriticalAlert(
        NotificationCategory.SECURITY,
        'SECURITY_EVENT',
        NotificationPriority.HIGH
      )
    ).toBe(true);

    expect(
      NotificationService.isCriticalAlert(
        NotificationCategory.SUBSCRIPTION,
        'TENANT_SUSPENDED',
        NotificationPriority.CRITICAL
      )
    ).toBe(true);

    expect(
      NotificationService.isCriticalAlert(
        NotificationCategory.ATTENDANCE,
        'ATTENDANCE_CHECK_IN',
        NotificationPriority.LOW
      )
    ).toBe(false);
  });

  it('formats dates safely using tenant timezone with fallback', () => {
    const d = new Date('2026-12-14T18:45:00.000Z'); // Dec 15 in IST (+05:30)
    const ist = NotificationService.formatDateInTenantTimezone(d, 'Asia/Kolkata');
    const utc = NotificationService.formatDateInTenantTimezone(d, 'UTC');
    expect(ist).toContain('15');
    expect(utc).toContain('14');
    // Invalid timezone falls back gracefully without throwing
    expect(() => NotificationService.formatDateInTenantTimezone(d, 'Invalid/Timezone')).not.toThrow();
  });
});

