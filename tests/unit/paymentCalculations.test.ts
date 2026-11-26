import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { InvoiceStatus, InvoiceLineItemType } from '../../src/shared/enums/invoice.enum';
import { RazorpayProvider } from '../../src/modules/payments/gateway/razorpay.provider';
import { Types } from 'mongoose';

describe('Unit: Payment Calculations & Gateway Integrity', () => {
  it('should enforce strict integer minor unit arithmetic (paise) with zero floating errors', () => {
    const item1Paise = 49999; // ₹499.99
    const item2Paise = 25001; // ₹250.01
    const totalPaise = item1Paise + item2Paise;

    expect(totalPaise).toBe(75000);
    expect(Number.isInteger(totalPaise)).toBe(true);
    expect(totalPaise / 100).toBe(750);
  });

  it('should automatically recalculate outstanding balance and reconcile invoice status on save', async () => {
    const tenantId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const userId = new Types.ObjectId();

    const invoice = new InvoiceModel({
      tenantId,
      customerId,
      invoiceNumber: 'INV-TEST-0001',
      issueDate: new Date(),
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      businessSnapshot: { name: 'Test Gym', category: 'Fitness' },
      customerSnapshot: { customerCode: 'CUST-001', fullName: 'Alice', phone: '9999999999' },
      lineItems: [
        {
          description: 'Monthly Pass',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 100000,
          totalPrice: 100000,
          currency: 'INR'
        }
      ],
      subtotal: 100000,
      totalAmount: 100000,
      paidAmount: 0,
      currency: 'INR',
      status: InvoiceStatus.ISSUED,
      createdBy: userId,
      updatedBy: userId
    });

    await invoice.save();
    expect(invoice.outstandingBalance).toBe(100000);
    expect(invoice.status).toBe(InvoiceStatus.ISSUED);

    // Partial payment
    invoice.paidAmount = 40000;
    await invoice.save();
    expect(invoice.outstandingBalance).toBe(60000);
    expect(invoice.status).toBe(InvoiceStatus.PARTIALLY_PAID);

    // Full settlement
    invoice.paidAmount = 100000;
    await invoice.save();
    expect(invoice.outstandingBalance).toBe(0);
    expect(invoice.status).toBe(InvoiceStatus.PAID);
    expect(invoice.paidAt).toBeDefined();

    // Void protection: voided invoice should not revert to paid
    invoice.status = InvoiceStatus.VOID;
    invoice.paidAmount = 100000;
    await invoice.save();
    expect(invoice.status).toBe(InvoiceStatus.VOID);
  });

  it('should correctly verify valid and tampered Razorpay payment signatures', () => {
    const secret = 'test_secret_key_abcdef123456';
    const provider = new RazorpayProvider({ keySecret: secret });

    const orderId = 'order_abc123';
    const paymentId = 'pay_xyz789';
    const payload = `${orderId}|${paymentId}`;

    const validSignature = crypto
      .createHmac('sha256', secret)
      .update(payload)
      .digest('hex');

    // Valid signature
    expect(
      provider.verifyPaymentSignature({
        orderId,
        paymentId,
        signature: validSignature,
        secret
      })
    ).toBe(true);

    // Tampered paymentId
    expect(
      provider.verifyPaymentSignature({
        orderId,
        paymentId: 'pay_xyz790',
        signature: validSignature,
        secret
      })
    ).toBe(false);

    // Forged signature
    expect(
      provider.verifyPaymentSignature({
        orderId,
        paymentId,
        signature: 'deadbeef1234567890abcdef',
        secret
      })
    ).toBe(false);
  });

  it('should correctly verify valid and tampered Razorpay webhook signatures with raw body', () => {
    const webhookSecret = 'whsec_9876543210fedcba';
    const provider = new RazorpayProvider({ webhookSecret });

    const rawPayload = JSON.stringify({
      entity: 'event',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_123456',
            order_id: 'order_987654',
            amount: 50000,
            status: 'captured'
          }
        }
      }
    });

    const rawBuffer = Buffer.from(rawPayload, 'utf8');
    const validSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBuffer)
      .digest('hex');

    // Valid raw body signature
    expect(
      provider.verifyWebhookSignature({
        rawBody: rawBuffer,
        signature: validSignature,
        secret: webhookSecret
      })
    ).toBe(true);

    // Tampered payload (e.g. modified amount)
    const tamperedPayload = rawPayload.replace('50000', '10000');
    expect(
      provider.verifyWebhookSignature({
        rawBody: Buffer.from(tamperedPayload, 'utf8'),
        signature: validSignature,
        secret: webhookSecret
      })
    ).toBe(false);
  });
});

