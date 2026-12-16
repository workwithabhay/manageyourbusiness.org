const escapeHtml = (input: string): string =>
  String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function renderEmailShell(params: {
  businessName: string;
  accentColor?: string;
  badgeText: string;
  title: string;
  greetingName: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const safeBusiness = escapeHtml(params.businessName || 'ManageKaro');
  const accent = params.accentColor || '#0284c7';

  const ctaBlock =
    params.ctaUrl && params.ctaLabel
      ? `<div style="margin:24px 0 8px 0;">
          <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </div>`
      : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(params.title)}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background-color:#f8fafc;margin:0;padding:24px;color:#0f172a;">
  <div style="max-width:580px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e2e8f0;padding:28px;">
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${accent};margin-bottom:6px;">
      ManageKaro &bull; ${escapeHtml(params.badgeText)}
    </div>
    <div style="font-size:16px;font-weight:700;color:#0f172a;margin-bottom:16px;">${safeBusiness}</div>
    <h1 style="font-size:20px;font-weight:700;color:#0f172a;margin:0 0 14px 0;">${escapeHtml(params.title)}</h1>
    <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 14px 0;">
      Hello <strong>${escapeHtml(params.greetingName)}</strong>,
    </p>
    ${params.bodyHtml}
    ${ctaBlock}
    <div style="font-size:12px;color:#64748b;margin-top:26px;padding-top:14px;border-top:1px solid #f1f5f9;">
      Sent by ${safeBusiness} via ManageKaro Payments &copy; ${new Date().getUTCFullYear()}
    </div>
  </div>
</body>
</html>`;
}

function renderSummaryRows(rows: Array<{ label: string; value: string }>): string {
  return `<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;background:#f8fafc;border-radius:10px;">
    ${rows
      .map(
        (r) => `<tr>
          <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">${escapeHtml(r.label)}</td>
          <td style="padding:10px 14px;font-weight:700;color:#0f172a;text-align:right;border-bottom:1px solid #e2e8f0;">${escapeHtml(r.value)}</td>
        </tr>`
      )
      .join('')}
  </table>`;
}

// 1. Payment Request Email
export function renderPaymentRequestEmail(data: {
  customerName: string;
  businessName: string;
  branchName?: string;
  description: string;
  amountFormatted: string;
  invoiceNumber: string;
  dueDateFormatted: string;
  paymentUrl: string;
  instructions?: string;
  isMembership?: boolean;
}): { subject: string; html: string; text: string } {
  const subject = data.isMembership
    ? `Complete Your Membership Payment – ${data.businessName}`
    : `Complete Your Payment – ${data.businessName}`;

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Business', value: data.businessName },
    ...(data.branchName ? [{ label: 'Branch', value: data.branchName }] : []),
    { label: 'Description', value: data.description },
    { label: 'Invoice Number', value: data.invoiceNumber },
    { label: 'Amount Due', value: data.amountFormatted },
    { label: 'Due Date', value: data.dueDateFormatted }
  ];

  const instructionsBlock = data.instructions
    ? `<p style="font-size:13px;line-height:1.5;color:#475569;background:#f1f5f9;padding:12px;border-radius:8px;"><strong>Instructions:</strong> ${escapeHtml(data.instructions)}</p>`
    : `<p style="font-size:13px;line-height:1.5;color:#475569;">Open the secure payment link below to scan the UPI QR code or pay via PhonePe, Google Pay, Paytm, or BHIM, then upload your payment screenshot for quick verification.</p>`;

  const html = renderEmailShell({
    businessName: data.businessName,
    accentColor: '#0284c7',
    badgeText: 'UPI Payment Request',
    title: subject,
    greetingName: data.customerName,
    bodyHtml: `
      <p style="font-size:14px;line-height:1.6;color:#334155;">
        A payment of <strong>${escapeHtml(data.amountFormatted)}</strong> is due for <strong>${escapeHtml(data.description)}</strong>.
      </p>
      ${renderSummaryRows(rows)}
      ${instructionsBlock}
    `,
    ctaLabel: `Pay ${data.amountFormatted} via UPI`,
    ctaUrl: data.paymentUrl
  });

  const text = [
    `Hello ${data.customerName},`,
    '',
    `Complete your payment for ${data.businessName}${data.branchName ? ` (${data.branchName})` : ''}.`,
    `Description: ${data.description}`,
    `Invoice: ${data.invoiceNumber}`,
    `Amount Due: ${data.amountFormatted}`,
    `Due Date: ${data.dueDateFormatted}`,
    '',
    `Pay securely & upload proof here: ${data.paymentUrl}`,
    data.instructions ? `Instructions: ${data.instructions}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

// 2. Proof Submitted Confirmation Email
export function renderProofSubmittedEmail(data: {
  customerName: string;
  businessName: string;
  invoiceNumber: string;
  submittedAmountFormatted: string;
  utrReference?: string;
}): { subject: string; html: string; text: string } {
  const subject = `Payment Proof Submitted – ${data.businessName}`;
  const confirmationLine = 'Your payment proof has been submitted and is awaiting verification.';

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Invoice Number', value: data.invoiceNumber },
    { label: 'Submitted Amount', value: data.submittedAmountFormatted },
    ...(data.utrReference ? [{ label: 'UPI Reference / UTR', value: data.utrReference }] : []),
    { label: 'Status', value: 'Pending Staff Verification' }
  ];

  const html = renderEmailShell({
    businessName: data.businessName,
    accentColor: '#d97706',
    badgeText: 'Proof Received',
    title: 'Payment Proof Under Review',
    greetingName: data.customerName,
    bodyHtml: `
      <p style="font-size:14px;line-height:1.6;color:#334155;">
        ${confirmationLine} Our team will verify your transfer and send you a payment confirmation shortly.
      </p>
      ${renderSummaryRows(rows)}
    `
  });

  const text = [
    `Hello ${data.customerName},`,
    '',
    confirmationLine,
    `Invoice: ${data.invoiceNumber}`,
    `Submitted Amount: ${data.submittedAmountFormatted}`,
    data.utrReference ? `UTR Reference: ${data.utrReference}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

// 3. Payment Approved Email
export function renderPaymentApprovedEmail(data: {
  customerName: string;
  businessName: string;
  invoiceNumber: string;
  approvedAmountFormatted: string;
  remainingBalanceFormatted: string;
  isFullyPaid: boolean;
  paymentNumber: string;
  receiptNumber: string;
  utrReference?: string;
  receiptAccessUrl?: string;
  remainingPaymentUrl?: string;
}): { subject: string; html: string; text: string } {
  const subject = `Payment Confirmed – ${data.businessName}`;

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Invoice Number', value: data.invoiceNumber },
    { label: 'Verified Amount', value: data.approvedAmountFormatted },
    { label: 'Payment Reference', value: data.paymentNumber },
    { label: 'Receipt Number', value: data.receiptNumber },
    ...(data.utrReference ? [{ label: 'UPI / UTR Reference', value: data.utrReference }] : []),
    { label: 'Remaining Balance', value: data.isFullyPaid ? '₹0 (Paid in Full)' : data.remainingBalanceFormatted }
  ];

  const followUp = !data.isFullyPaid && data.remainingPaymentUrl
    ? `<p style="font-size:13px;line-height:1.6;color:#475569;">A remaining balance of <strong>${escapeHtml(data.remainingBalanceFormatted)}</strong> is still open on this invoice. You may complete the remaining balance using the same payment link when ready.</p>`
    : '';

  const html = renderEmailShell({
    businessName: data.businessName,
    accentColor: '#059669',
    badgeText: 'Payment Confirmed',
    title: subject,
    greetingName: data.customerName,
    bodyHtml: `
      <p style="font-size:14px;line-height:1.6;color:#334155;">
        Thank you! Your payment of <strong>${escapeHtml(data.approvedAmountFormatted)}</strong> has been verified and recorded for Invoice <strong>${escapeHtml(data.invoiceNumber)}</strong>.
      </p>
      ${renderSummaryRows(rows)}
      ${followUp}
    `,
    ctaLabel: !data.isFullyPaid && data.remainingPaymentUrl ? 'Pay Remaining Balance' : 'View Receipt Details',
    ctaUrl: !data.isFullyPaid && data.remainingPaymentUrl ? data.remainingPaymentUrl : data.receiptAccessUrl
  });

  const text = [
    `Hello ${data.customerName},`,
    '',
    `Your payment of ${data.approvedAmountFormatted} for ${data.businessName} has been confirmed.`,
    `Invoice: ${data.invoiceNumber}`,
    `Payment Number: ${data.paymentNumber}`,
    `Receipt Number: ${data.receiptNumber}`,
    data.utrReference ? `UPI / UTR Reference: ${data.utrReference}` : '',
    `Remaining Balance: ${data.isFullyPaid ? '₹0 (Paid in Full)' : data.remainingBalanceFormatted}`,
    !data.isFullyPaid && data.remainingPaymentUrl ? `Remaining payment link: ${data.remainingPaymentUrl}` : '',
    data.receiptAccessUrl ? `Receipt access: ${data.receiptAccessUrl}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

// 4. Payment Rejected Email
export function renderPaymentRejectedEmail(data: {
  customerName: string;
  businessName: string;
  invoiceNumber: string;
  requestNumber: string;
  rejectionReason: string;
  resubmitUrl?: string;
}): { subject: string; html: string; text: string } {
  const subject = 'Action Required – Payment Verification';

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Business', value: data.businessName },
    { label: 'Invoice Number', value: data.invoiceNumber },
    { label: 'Request Reference', value: data.requestNumber },
    { label: 'Reason', value: data.rejectionReason }
  ];

  const html = renderEmailShell({
    businessName: data.businessName,
    accentColor: '#dc2626',
    badgeText: 'Verification Action Required',
    title: subject,
    greetingName: data.customerName,
    bodyHtml: `
      <p style="font-size:14px;line-height:1.6;color:#334155;">
        We could not verify your recent payment screenshot for Invoice <strong>${escapeHtml(data.invoiceNumber)}</strong>.
      </p>
      ${renderSummaryRows(rows)}
      <p style="font-size:13px;line-height:1.6;color:#475569;">
        Please reopen your payment link to upload a clearer or corrected payment screenshot with the matching UPI transfer details.
      </p>
    `,
    ctaLabel: data.resubmitUrl ? 'Resubmit Payment Proof' : undefined,
    ctaUrl: data.resubmitUrl
  });

  const text = [
    `Hello ${data.customerName},`,
    '',
    `Your payment submission for Invoice ${data.invoiceNumber} (${data.businessName}) requires attention.`,
    `Reason: ${data.rejectionReason}`,
    data.resubmitUrl
      ? `Resubmit corrected proof here: ${data.resubmitUrl}`
      : `Please reopen your original payment link (Request ${data.requestNumber}) to submit corrected proof.`
  ].join('\n');

  return { subject, html, text };
}

