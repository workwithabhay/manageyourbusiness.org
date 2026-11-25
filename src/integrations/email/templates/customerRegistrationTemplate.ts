export interface CustomerRegistrationEmailData {
  customerName: string;
  customerCode: string;
  businessName: string;
  submitMessage?: string;
}

export const renderCustomerRegistrationEmail = (
  data: CustomerRegistrationEmailData
): { html: string; text: string; subject: string } => {
  const subject = `Registration Confirmed - Welcome to ${data.businessName}`;
  const text = `Hello ${data.customerName}!\n\nYour registration with ${data.businessName} has been successfully confirmed.\n\nYour Customer ID: ${data.customerCode}\n\n${data.submitMessage || 'Welcome to our facility!'}\n\nThank you for registering with us!`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0; padding: 28px; }
    .brand { font-size: 18px; font-weight: 700; color: #0284c7; margin-bottom: 12px; }
    .title { font-size: 20px; font-weight: 700; color: #0f172a; margin: 12px 0; }
    .badge-box { background-color: #f0fdf4; border: 1px solid #bbf7d0; padding: 16px; border-radius: 6px; margin: 20px 0; }
    .code-label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #166534; font-weight: 600; }
    .code-val { font-size: 24px; font-weight: 800; color: #15803d; margin-top: 4px; font-family: monospace; }
    .message { font-size: 14px; line-height: 1.6; color: #334155; margin: 16px 0; }
    .footer { font-size: 12px; color: #94a3b8; text-align: center; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">${data.businessName}</div>
    <h2 class="title">Registration Confirmed</h2>
    <p class="message">Hello <strong>${data.customerName}</strong>,</p>
    <p class="message">Your registration has been successfully received and recorded.</p>
    <div class="badge-box">
      <div class="code-label">Your Customer ID</div>
      <div class="code-val">${data.customerCode}</div>
    </div>
    <p class="message">${data.submitMessage || 'We look forward to serving you.'}</p>
    <div class="footer">
      Powered by MBackend SaaS &copy; 2026.
    </div>
  </div>
</body>
</html>
`;

  return { html, text, subject };
};

