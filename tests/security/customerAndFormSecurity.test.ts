import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { TenantStatus } from '../../src/shared/enums/tenantStatus.enum';
import { FormTemplateType, FormStatus } from '../../src/shared/enums/form.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { RegistrationFormModel } from '../../src/modules/forms/registrationForm.model';
import { RegistrationFormVersionModel } from '../../src/modules/forms/registrationFormVersion.model';
import { PREDEFINED_TEMPLATES } from '../../src/modules/forms/templates/predefinedTemplates';
import { CryptoUtil } from '../../src/shared/utils/crypto';

const app = createApp();
const request = supertest(app);

describe('Security Tests: Multi-Tenant Isolation, Role Permissions & Gateway Guards', () => {
  let tenantA: any;
  let tenantB: any;
  let customerAId: string;
  let formAId: string;
  let receptionistContext: any;

  beforeAll(async () => {
    tenantA = await TestFactory.createTenantContext({ tenantName: 'Tenant Alpha' });
    tenantB = await TestFactory.createTenantContext({ tenantName: 'Tenant Beta' });

    // Create a customer in Tenant A
    const custRes = await request
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .set('x-tenant-id', tenantA.tenant._id.toString())
      .send({
        firstName: 'Alpha',
        lastName: 'Member',
        phone: '9111122222'
      });
    customerAId = custRes.body.data._id;

    // Create a form in Tenant A
    const formRes = await request
      .post('/api/v1/registration-forms')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .set('x-tenant-id', tenantA.tenant._id.toString())
      .send({
        name: 'Alpha Registration Form',
        templateType: FormTemplateType.GYM
      });
    formAId = formRes.body.data._id;

    // Create receptionist staff in Tenant A
    receptionistContext = await TestFactory.createStaffUser(
      tenantA.tenant._id,
      TenantRole.RECEPTIONIST
    );
  });

  it('SECURITY: Blocks Tenant B from viewing Tenant A customers (Cross-Tenant Scoping)', async () => {
    const res = await request
      .get(`/api/v1/customers/${customerAId}`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .set('x-tenant-id', tenantB.tenant._id.toString());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe(ErrorCodes.CUSTOMER_NOT_FOUND);
  });

  it('SECURITY: Blocks Tenant B from modifying Tenant A customers', async () => {
    const res = await request
      .put(`/api/v1/customers/${customerAId}`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .set('x-tenant-id', tenantB.tenant._id.toString())
      .send({
        firstName: 'Hacked'
      });

    expect(res.status).toBe(404);
  });

  it('SECURITY: Blocks Tenant B from accessing or publishing Tenant A forms', async () => {
    const res = await request
      .post(`/api/v1/registration-forms/${formAId}/publish`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .set('x-tenant-id', tenantB.tenant._id.toString())
      .send();

    expect(res.status).toBe(404);
  });

  it('SECURITY: RBAC allows Receptionist to view/create customers but blocks archival', async () => {
    // Receptionist creates a customer -> allowed
    const createRes = await request
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${receptionistContext.accessToken}`)
      .set('x-tenant-id', tenantA.tenant._id.toString())
      .send({
        firstName: 'Desk',
        lastName: 'Walk-in',
        phone: '9222233333'
      });
    expect(createRes.status).toBe(201);
    const newCustId = createRes.body.data._id;

    // Receptionist attempts to archive customer -> forbidden
    const deleteRes = await request
      .delete(`/api/v1/customers/${newCustId}`)
      .set('Authorization', `Bearer ${receptionistContext.accessToken}`)
      .set('x-tenant-id', tenantA.tenant._id.toString());
    expect(deleteRes.status).toBe(403);
    expect(deleteRes.body.error.code).toBe(ErrorCodes.AUTH_FORBIDDEN);
  });

  it('SECURITY: RBAC blocks Receptionist from creating forms or rotating QR tokens', async () => {
    const formRes = await request
      .post('/api/v1/registration-forms')
      .set('Authorization', `Bearer ${receptionistContext.accessToken}`)
      .set('x-tenant-id', tenantA.tenant._id.toString())
      .send({
        name: 'Unauthorized Form',
        templateType: FormTemplateType.CUSTOM
      });
    expect(formRes.status).toBe(403);

    const rotateRes = await request
      .post('/api/v1/registration-qr/rotate')
      .set('Authorization', `Bearer ${receptionistContext.accessToken}`)
      .set('x-tenant-id', tenantA.tenant._id.toString())
      .send();
    expect(rotateRes.status).toBe(403);
  });

  it('SECURITY: Suspended business blocks public registration with 403 TENANT_SUSPENDED', async () => {
    // Create suspended tenant
    const suspendedBiz = await TestFactory.createTenantContext({
      tenantName: 'Suspended Gym',
      tenantStatus: TenantStatus.SUSPENDED
    });

    const pubToken = CryptoUtil.generatePublicToken();
    const form = await RegistrationFormModel.create({
      tenantId: suspendedBiz.tenant._id,
      name: 'Suspended Form',
      templateType: FormTemplateType.GYM,
      status: FormStatus.ACTIVE,
      currentPublishedVersion: 1,
      publicToken: pubToken,
      fields: PREDEFINED_TEMPLATES[FormTemplateType.GYM].fields,
      submitMessage: 'Welcome',
      createdBy: suspendedBiz.user._id,
      updatedBy: suspendedBiz.user._id
    });

    await RegistrationFormVersionModel.create({
      tenantId: suspendedBiz.tenant._id,
      formId: form._id,
      version: 1,
      title: 'Suspended Form',
      fields: form.fields,
      submitMessage: 'Welcome',
      publishedBy: suspendedBiz.user._id
    });

    // Public request to suspended business
    const pubRes = await request
      .get(`/api/v1/public/registration/${pubToken}`);

    expect(pubRes.status).toBe(403);
    expect(pubRes.body.error.code).toBe(ErrorCodes.TENANT_SUSPENDED);
  });

  it('SECURITY: Expired subscription blocks public registration with 403 SUBSCRIPTION_EXPIRED', async () => {
    // Create tenant with expired subscription
    const expiredBiz = await TestFactory.createTenantContext({
      tenantName: 'Expired Subscription Centre',
      subscriptionExpired: true
    });

    const pubToken = CryptoUtil.generatePublicToken();
    const form = await RegistrationFormModel.create({
      tenantId: expiredBiz.tenant._id,
      name: 'Expired Biz Form',
      templateType: FormTemplateType.GENERAL,
      status: FormStatus.ACTIVE,
      currentPublishedVersion: 1,
      publicToken: pubToken,
      fields: PREDEFINED_TEMPLATES[FormTemplateType.GENERAL].fields,
      submitMessage: 'Welcome',
      createdBy: expiredBiz.user._id,
      updatedBy: expiredBiz.user._id
    });

    await RegistrationFormVersionModel.create({
      tenantId: expiredBiz.tenant._id,
      formId: form._id,
      version: 1,
      title: 'Expired Biz Form',
      fields: form.fields,
      submitMessage: 'Welcome',
      publishedBy: expiredBiz.user._id
    });

    const pubRes = await request
      .get(`/api/v1/public/registration/${pubToken}`);

    expect(pubRes.status).toBe(403);
    expect(pubRes.body.error.code).toBe(ErrorCodes.SUBSCRIPTION_EXPIRED);
  });
});
