export interface OtpEmailData {
  recipientName?: string;
  otp: string;
  purpose: 'Registration' | 'Login' | 'Super Admin Authentication';
  expiryMinutes: number;
}

export const renderOtpEmail = (data: OtpEmailData): { html: string; text: string; subject: string } => {
  const subject = `Your Verification Code for ${data.purpose}`;
  const text = `Hello ${data.recipientName || 'there'},\n\nYour one-time verification code (OTP) for ${data.purpose} is: ${data.otp}\n\nThis code will expire in ${data.expiryMinutes} minutes. For security, never share this code with anyone.\n\nIf you did not request this verification code, please ignore this email.`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f4f6f8; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 500px; margin: 0 auto; background: #ffffff; border-radius: 10px; border: 1px solid #e2e8f0; padding: 32px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
    .header { text-align: center; margin-bottom: 24px; }
    .brand { font-size: 20px; font-weight: 700; color: #2563eb; letter-spacing: -0.5px; }
    .title { font-size: 18px; font-weight: 600; margin-top: 12px; color: #0f172a; }
    .otp-box { background: #f8fafc; border: 2px dashed #cbd5e1; border-radius: 8px; text-align: center; padding: 18px; margin: 24px 0; }
    .otp-code { font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #1e3a8a; font-family: monospace; }
    .info { font-size: 14px; line-height: 1.6; color: #475569; }
    .footer { font-size: 12px; color: #94a3b8; text-align: center; margin-top: 32px; border-top: 1px solid #f1f5f9; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="brand">MBackend Operations SaaS</div>
      <div class="title">${data.purpose} Verification</div>
    </div>
    <p class="info">Hello ${data.recipientName || 'there'},</p>
    <p class="info">Please use the verification code below to complete your ${data.purpose.toLowerCase()}:</p>
    <div class="otp-box">
      <div class="otp-code">${data.otp}</div>
    </div>
    <p class="info">This code is valid for <strong>${data.expiryMinutes} minutes</strong>. For your security, do not share this code with anyone.</p>
    <div class="footer">
      If you did not request this verification code, please ignore this email or contact support if you suspect unauthorized access.
    </div>
  </div>
</body>
</html>
`;

  return { html, text, subject };
};

