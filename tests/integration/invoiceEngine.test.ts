import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { InvoiceService } from '../../src/modules/invoices/invoice.service';
import { InvoiceStatus, InvoiceLineItemType } from '../../src/shared/enums/invoice.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

describe('Integration: Invoice Engine & Atomic Sequential Numbering', () => {
  let contextA: any;
  let contextB: any;
  let customerA: any;

  beforeAll(async () => {
    contextA = await TestFactory.createTenantContext({ tenantName: 'Apex Studio A' });
    contextB = await TestFactory.createTenantContext({ tenantName: 'Apex Studio B' });

    customerA = await CustomerModel.create({
      tenantId: contextA.tenant._id,
      branchId: contextA.branch._id,
      customerCode: 'APEX-101',
      firstName: 'Pooja',
      lastName: 'Hegde',
      fullName: 'Pooja Hegde',
      phone: '9888877771',
      normalizedPhone: '9888877771',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });
  });

  describe('Sequential Numbering & Multi-Tenant Separation', () => {
    it('generates sequential numbers scoped to tenant (INV-YYYY-000001, INV-YYYY-000002)', async () => {
      const year = new Date().getUTCFullYear().toString();

      const num1 = await InvoiceService.generateInvoiceNumber(contextA.tenant._id);
      const num2 = await InvoiceService.generateInvoiceNumber(contextA.tenant._id);
      expect(num1).toBe(`INV-${year}-000001`);
      expect(num2).toBe(`INV-${year}-000002`);

      // Tenant B starts at 000001 independently
      const numB1 = await InvoiceService.generateInvoiceNumber(contextB.tenant._id);
      expect(numB1).toBe(`INV-${year}-000001`);
    });
  });

  describe('Invoice Query, Immutability & Safe Voiding', () => {
    let invoiceId: string;

    beforeAll(async () => {
      const invoice = await InvoiceService.createInvoice(contextA.tenant._id, {
        customerId: customerA._id,
        dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        lineItems: [
          {
            description: 'Annual Pilates Pass',
            type: InvoiceLineItemType.PLAN,
            quantity: 1,
            unitPrice: 2400000,
            totalPrice: 2400000,
            currency: 'INR'
          }
        ],
        subtotal: 2400000,
        totalAmount: 2400000,
        createdBy: contextA.user._id
      });
      invoiceId = invoice._id.toString();
    });

    it('Step 1: Retrieves paginated invoice list with customer details populated', async () => {
      const res = await request
        .get('/api/v1/invoices?page=1&limit=10')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      expect(res.body.data[0].customerSnapshot.fullName).toBe('Pooja Hegde');
      expect(res.body.meta.pagination.total).toBeGreaterThanOrEqual(1);
    });

    it('Step 2: Retrieves single invoice detail by ID', async () => {
      const res = await request
        .get(`/api/v1/invoices/${invoiceId}`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data._id.toString()).toBe(invoiceId);
      expect(res.body.data.subtotal).toBe(2400000);
      expect(res.body.data.totalAmount).toBe(2400000);
      expect(res.body.data.status).toBe(InvoiceStatus.ISSUED);
    });

    it('Step 3: Renders formatted HTML invoice with print layout and status badge', async () => {
      const res = await request
        .get(`/api/v1/invoices/${invoiceId}/render`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.text).toContain('<!DOCTYPE html>');
      expect(res.text).toContain('Pooja Hegde');
      expect(res.text).toContain('Annual Pilates Pass');
      expect(res.text).toContain('24000.00'); // Formatted currency
    });

    it('Step 4: Voids invoice with audit reason', async () => {
      const res = await request
        .post(`/api/v1/invoices/${invoiceId}/void`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({ reason: 'Customer requested plan alteration' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(InvoiceStatus.VOID);
      expect(res.body.data.voidDetails.reason).toBe('Customer requested plan alteration');
      expect(res.body.data.voidDetails.voidedAt).toBeDefined();
    });

    it('Step 5: Rejects attempting to void an already voided invoice', async () => {
      const res = await request
        .post(`/api/v1/invoices/${invoiceId}/void`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({ reason: 'Duplicate void attempt' });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Invoice is already voided');
    });

    it('Step 6: Prevents cross-tenant access to invoices', async () => {
      const res = await request
        .get(`/api/v1/invoices/${invoiceId}`)
        .set('Authorization', `Bearer ${contextB.accessToken}`)
        .set('x-tenant-id', contextB.tenant._id.toString());

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ErrorCodes.INVOICE_NOT_FOUND);
    });
  });
});

