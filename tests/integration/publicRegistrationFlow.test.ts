import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { FormTemplateType } from '../../src/shared/enums/form.enum';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { EmailService } from '../../src/integrations/email/email.service';
import { MockEmailProvider } from '../../src/integrations/email/mock.provider';

const app = createApp();
const request = supertest(app);

describe('Integration Tests: Registration QR & Public Customer Registration Flow', () => {
  let context: any;
  let formId: string;
  let publicToken: string;
  let mockEmailProvider: MockEmailProvider;

  beforeAll(async () => {
    context = await TestFactory.createTenantContext({ tenantName: 'Zen Yoga Studio' });

    // Enable mock email provider to intercept sent emails
    mockEmailProvider = new MockEmailProvider();
    EmailService.setProvider(mockEmailProvider);

    // Create and activate a form for this tenant
    const createRes = await request
      .post('/api/v1/registration-forms')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        name: 'Zen Yoga Admission Form',
        templateType: FormTemplateType.YOGA
      });

    formId = createRes.body.data._id;

    // Activate it
    await request
      .post(`/api/v1/registration-forms/${formId}/activate`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send();
  });

  it('Step 1: Business retrieves active Registration QR details', async () => {
    const res = await request
      .get('/api/v1/registration-qr')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString());

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.publicToken).toBeDefined();
    expect(res.body.data.registrationUrl).toContain(`/register/${res.body.data.publicToken}`);
    expect(res.body.data.businessName).toBe('Zen Yoga Studio');

    publicToken = res.body.data.publicToken;
  });

  it('Step 2: Unauthenticated customer fetches public form schema by token', async () => {
    const res = await request
      .get(`/api/v1/public/registration/${publicToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.businessName).toBe('Zen Yoga Studio');
    expect(res.body.data.fields).toBeDefined();
    expect(res.body.data.fields.length).toBeGreaterThan(0);

    // Verify system fields are present
    const hasFirstName = res.body.data.fields.some((f: any) => f.key === 'firstName');
    const hasPhone = res.body.data.fields.some((f: any) => f.key === 'phone');
    expect(hasFirstName).toBe(true);
    expect(hasPhone).toBe(true);

    // Verify internal private database fields are omitted
    expect(res.body.data.tenantId).toBeUndefined();
    expect(res.body.data.createdBy).toBeUndefined();
  });

  it('Step 3: Unauthenticated customer successfully submits registration with custom fields', async () => {
    mockEmailProvider.clear();

    const idempotencyKey = 'client-uuid-reg-101';
    const res = await request
      .post(`/api/v1/public/registration/${publicToken}/submit`)
      .send({
        idempotencyKey,
        data: {
          firstName: 'Ananya',
          lastName: 'Sen',
          phone: '9988776655',
          email: 'ananya.sen@example.com',
          gender: 'FEMALE',
          experienceLevel: 'Intermediate (1-2 Years)',
          batchPreference: 'Morning Batch (6:30 AM - 7:30 AM)'
        }
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.customer.customerCode).toMatch(/^CUST-\d{5}/);
    expect(res.body.data.customer.fullName).toBe('Ananya Sen');

    // WhatsApp handoff URL
    expect(res.body.data.whatsappUrl).toContain('https://wa.me/919988776655?text=');

    // Verify customer document in DB
    const customer = await CustomerModel.findOne({ normalizedPhone: '9988776655' });
    expect(customer).toBeDefined();
    expect(customer!.registrationSource).toBe('PUBLIC_QR');
    expect(customer!.customFields.experienceLevel).toBe('Intermediate (1-2 Years)');

    // Verify confirmation email was queued/sent
    const sentMails = mockEmailProvider.sentEmails;
    expect(sentMails.length).toBeGreaterThanOrEqual(1);
    expect(sentMails[0].to).toBe('ananya.sen@example.com');
    expect(sentMails[0].subject).toContain('Registration Confirmed');
  });

  it('Step 4: Idempotent resubmission with same key returns existing customer without duplicate creation', async () => {
    const initialCustomerCount = await CustomerModel.countDocuments({ tenantId: context.tenant._id });

    const res = await request
      .post(`/api/v1/public/registration/${publicToken}/submit`)
      .send({
        idempotencyKey: 'client-uuid-reg-101',
        data: {
          firstName: 'Ananya',
          lastName: 'Sen',
          phone: '9988776655',
          email: 'ananya.sen@example.com',
          gender: 'FEMALE',
          experienceLevel: 'Intermediate (1-2 Years)',
          batchPreference: 'Morning Batch (6:30 AM - 7:30 AM)'
        }
      });

    expect(res.status).toBe(200);
    expect(res.body.data.isIdempotentReplay).toBe(true);
    expect(res.body.data.customer.fullName).toBe('Ananya Sen');

    const finalCustomerCount = await CustomerModel.countDocuments({ tenantId: context.tenant._id });
    expect(finalCustomerCount).toBe(initialCustomerCount);
  });

  it('Step 5: Enforces dynamic validation on submitted fields', async () => {
    // Missing required phone
    const res = await request
      .post(`/api/v1/public/registration/${publicToken}/submit`)
      .send({
        data: {
          firstName: 'Incomplete',
          email: 'no.phone@example.com'
        }
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('Step 6: Business rotates QR token, invalidating previous public token', async () => {
    const rotateRes = await request
      .post('/api/v1/registration-qr/rotate')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send();

    expect(rotateRes.status).toBe(200);
    const newToken = rotateRes.body.data.publicToken;
    expect(newToken).not.toBe(publicToken);

    // Old token must fail with 404
    const oldTokenRes = await request
      .get(`/api/v1/public/registration/${publicToken}`);
    expect(oldTokenRes.status).toBe(404);

    // New token must succeed with 200
    const newTokenRes = await request
      .get(`/api/v1/public/registration/${newToken}`);
    expect(newTokenRes.status).toBe(200);
  });
});
