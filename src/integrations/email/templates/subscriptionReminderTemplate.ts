export interface SubscriptionReminderData {
  businessName: string;
  planName: string;
  daysRemaining: number;
  expiryDateFormatted: string;
}

export const renderSubscriptionReminderEmail = (
  data: SubscriptionReminderData
): { html: string; text: string; subject: string } => {
  const isExpiringToday = data.daysRemaining <= 0;
  const subject = isExpiringToday
    ? `Important: Your subscription for ${data.businessName} expires today!`
    : `Notice: Your subscription for ${data.businessName} expires in ${data.daysRemaining} days`;

  const text = isExpiringToday
    ? `Hello,\n\nYour subscription (${data.planName}) for ${data.businessName} expires today (${data.expiryDateFormatted}).\nPlease renew your plan now to prevent interruption of business operations.`
    : `Hello,\n\nYour subscription (${data.planName}) for ${data.businessName} will expire in ${data.daysRemaining} days on ${data.expiryDateFormatted}.\nPlease renew your plan to ensure continuous operational access.`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f4f6f8; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 10px; border: 1px solid #e2e8f0; padding: 32px; }
    .alert-box { background: ${isExpiringToday ? '#fee2e2' : '#fef3c7'}; border-left: 4px solid ${isExpiringToday ? '#ef4444' : '#f59e0b'}; padding: 16px; border-radius: 4px; margin: 20px 0; }
    .title { font-size: 18px; font-weight: 700; color: #0f172a; }
    .footer { font-size: 12px; color: #94a3b8; text-align: center; margin-top: 32px; border-top: 1px solid #f1f5f9; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="title">Subscription Expiry Notice</div>
    <div class="alert-box">
      <strong>${isExpiringToday ? 'Expires Today' : `Expires in ${data.daysRemaining} days`}</strong>
      <p style="margin: 6px 0 0 0;">Business: <strong>${data.businessName}</strong></p>
      <p style="margin: 4px 0 0 0;">Expiry Date: <strong>${data.expiryDateFormatted}</strong></p>
    </div>
    <p>Renew now from your business dashboard to avoid any interruption to your attendance check-ins and member records.</p>
    <div class="footer">
      MBackend SaaS Platform &copy; 2026.
    </div>
  </div>
</body>
</html>
`;

  return { html, text, subject };
};

