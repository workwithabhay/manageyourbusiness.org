export interface NotificationEmailTemplateData {
  businessName: string;
  recipientName?: string;
  categoryLabel: string;
  title: string;
  message: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  ctaLabel?: string;
  ctaUrl?: string;
  details?: Array<{ label: string; value: string }>;
}

const escapeHtml = (input: string): string =>
  input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const renderNotificationEmail = (
  data: NotificationEmailTemplateData
): { subject: string; html: string; text: string } => {
  const safeBusiness = escapeHtml(data.businessName || 'ManageKaro');
  const safeRecipient = data.recipientName ? escapeHtml(data.recipientName) : 'there';
  const safeTitle = escapeHtml(data.title);
  const safeMessage = escapeHtml(data.message);
  const safeCategory = escapeHtml(data.categoryLabel);

  const accentColor =
    data.priority === 'CRITICAL'
      ? '#dc2626'
      : data.priority === 'HIGH'
      ? '#d97706'
      : '#2563eb';

  const detailsLines =
    data.details && data.details.length > 0
      ? data.details.map((d) => `${d.label}: ${d.value}`).join('\n')
      : '';

  const detailsHtml =
    data.details && data.details.length > 0
      ? `<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
          ${data.details
            .map(
              (d) =>
                `<tr>
                  <td style="padding:6px 0;color:#64748b;border-bottom:1px solid #f1f5f9;">${escapeHtml(d.label)}</td>
                  <td style="padding:6px 0;font-weight:600;color:#0f172a;text-align:right;border-bottom:1px solid #f1f5f9;">${escapeHtml(d.value)}</td>
                </tr>`
            )
            .join('')}
        </table>`
      : '';

  const ctaHtml =
    data.ctaUrl && data.ctaLabel
      ? `<div style="margin-top:20px;">
          <a href="${escapeHtml(data.ctaUrl)}" style="display:inline-block;background:${accentColor};color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;">
            ${escapeHtml(data.ctaLabel)}
          </a>
        </div>`
      : '';

  const subject = `[${data.businessName || '100Cr'}] ${data.title}`;

  const text = [
    `Hello ${data.recipientName || 'there'},`,
    '',
    `${data.title}`,
    `${data.message}`,
    detailsLines ? `\n${detailsLines}` : '',
    data.ctaUrl ? `\nOpen in dashboard: ${data.ctaUrl}` : '',
    '',
    `Regards,\n${data.businessName || '100Cr SaaS Platform'}`
  ]
    .filter(Boolean)
    .join('\n');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background-color:#f8fafc;margin:0;padding:24px;color:#1e293b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #e2e8f0;padding:28px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${accentColor};margin-bottom:8px;">
      ${safeCategory}
    </div>
    <h1 style="font-size:18px;font-weight:700;color:#0f172a;margin:0 0 12px 0;">${safeTitle}</h1>
    <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 14px 0;">
      Hello ${safeRecipient},
    </p>
    <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 14px 0;">
      ${safeMessage}
    </p>
    ${detailsHtml}
    ${ctaHtml}
    <div style="font-size:12px;color:#94a3b8;margin-top:28px;padding-top:14px;border-top:1px solid #f1f5f9;">
      Sent by ${safeBusiness} via 100Cr Notifications &copy; ${new Date().getUTCFullYear()}
    </div>
  </div>
</body>
</html>`;

  return { subject, html, text };
};

