import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { FormTemplateType, FormStatus } from '../../src/shared/enums/form.enum';
import { RegistrationFormModel } from '../../src/modules/forms/registrationForm.model';
import { RegistrationSubmissionModel } from '../../src/modules/forms/registrationSubmission.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';

const app = createApp();
const request = supertest(app);

describe('Concurrency Tests: Form Activation & Atomic Customer Registration', () => {
  let context: any;

  beforeAll(async () => {
    await CustomerModel.init();
    await RegistrationSubmissionModel.init();
    context = await TestFactory.createTenantContext({ tenantName: 'Concurrency Testing Facility' });
  });

  it('CONCURRENCY: Two simultaneous form activation requests preserve single-active-form invariant', async () => {
    // Create 2 forms
    const [form1Res, form2Res] = await Promise.all([
      request
        .post('/api/v1/registration-forms')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ name: 'Form One', templateType: FormTemplateType.GYM }),
      request
        .post('/api/v1/registration-forms')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ name: 'Form Two', templateType: FormTemplateType.YOGA })
    ]);

    const f1Id = form1Res.body.data._id;
    const f2Id = form2Res.body.data._id;

    // Fire 2 simultaneous activation requests
    await Promise.allSettled([
      request
        .post(`/api/v1/registration-forms/${f1Id}/activate`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send(),
      request
        .post(`/api/v1/registration-forms/${f2Id}/activate`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send()
    ]);

    // Check database: exactly ONE form must have status ACTIVE for this tenant
    const activeForms = await RegistrationFormModel.find({
      tenantId: context.tenant._id,
      status: FormStatus.ACTIVE
    });

    expect(activeForms).toHaveLength(1);
  });

  it('CONCURRENCY: Two simultaneous customer creations with identical phone number produce exactly 1 success and 1 conflict', async () => {
    const concurrentPhone = '9777788888';

    const [res1, res2] = await Promise.all([
      request
        .post('/api/v1/customers')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          firstName: 'Simultaneous 1',
          phone: concurrentPhone
        }),
      request
        .post('/api/v1/customers')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          firstName: 'Simultaneous 2',
          phone: concurrentPhone
        })
    ]);

    const successCount = [res1, res2].filter((r) => r.status === 201).length;
    const conflictCount = [res1, res2].filter((r) => r.status === 409).length;

    expect(successCount).toBe(1);
    expect(conflictCount).toBe(1);

    const customersInDb = await CustomerModel.find({
      tenantId: context.tenant._id,
      normalizedPhone: concurrentPhone
    });
    expect(customersInDb).toHaveLength(1);
  });

  it('CONCURRENCY: Two simultaneous public submissions with identical idempotency key produce exactly 1 customer', async () => {
    // Create and activate a form
    const formRes = await request
      .post('/api/v1/registration-forms')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({ name: 'Public Concurrency Form', templateType: FormTemplateType.GENERAL });
    const fId = formRes.body.data._id;
    const token = formRes.body.data.publicToken;

    await request
      .post(`/api/v1/registration-forms/${fId}/activate`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send();

    const idempotencyKey = 'race-cond-idem-key-999';
    const targetPhone = '9666655555';

    const [res1, res2] = await Promise.all([
      request
        .post(`/api/v1/public/registration/${token}/submit`)
        .send({
          idempotencyKey,
          data: { firstName: 'Race1', phone: targetPhone }
        }),
      request
        .post(`/api/v1/public/registration/${token}/submit`)
        .send({
          idempotencyKey,
          data: { firstName: 'Race2', phone: targetPhone }
        })
    ]);

    // Both should be successful (either 201 or 200 replay), but only ONE customer created in DB
    const okResponses = [res1, res2].filter((r) => r.status === 200 || r.status === 201);
    expect(okResponses.length).toBeGreaterThanOrEqual(1);

    const createdCustomers = await CustomerModel.find({
      tenantId: context.tenant._id,
      normalizedPhone: targetPhone
    });
    expect(createdCustomers).toHaveLength(1);
  });
});
