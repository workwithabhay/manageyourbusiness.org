export interface WelcomeEmailData {
  ownerName: string;
  businessName: string;
  trialDurationDays: number;
}

export const renderWelcomeEmail = (data: WelcomeEmailData): { html: string; text: string; subject: string } => {
  const subject = `Welcome to MBackend SaaS - Your ${data.trialDurationDays}-Day Free Trial is Active!`;
  const text = `Welcome ${data.ownerName}!\n\nYour business account for "${data.businessName}" has been successfully created.\nYour ${data.trialDurationDays}-day free trial is now active with full access to all platform features.\n\nLog in now to configure your branches, staff, and operations.\n\nThank you for choosing MBackend SaaS!`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f4f6f8; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 540px; margin: 0 auto; background: #ffffff; border-radius: 10px; border: 1px solid #e2e8f0; padding: 32px; }
    .brand { font-size: 20px; font-weight: 700; color: #2563eb; }
    .title { font-size: 20px; font-weight: 700; color: #0f172a; margin: 16px 0; }
    .highlight { background-color: #eff6ff; border-left: 4px solid #3b82f6; padding: 14px; border-radius: 4px; margin: 20px 0; }
    .btn { display: inline-block; background-color: #2563eb; color: #ffffff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: 600; margin-top: 16px; }
    .footer { font-size: 12px; color: #94a3b8; text-align: center; margin-top: 32px; border-top: 1px solid #f1f5f9; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">MBackend Operations SaaS</div>
    <h2 class="title">Welcome, ${data.ownerName}!</h2>
    <p>Your business <strong>${data.businessName}</strong> is registered and ready.</p>
    <div class="highlight">
      <strong>Free Trial Active:</strong> You have full, unrestricted access to all membership, attendance, and business operation features for the next <strong>${data.trialDurationDays} days</strong>.
    </div>
    <p>Start setting up your business profile, default branch, and staff members today.</p>
    <div class="footer">
      MBackend SaaS Platform &copy; 2026. All rights reserved.
    </div>
  </div>
</body>
</html>
`;

  return { html, text, subject };
};

