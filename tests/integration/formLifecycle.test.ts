import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { FormStatus, FormTemplateType, FormFieldType } from '../../src/shared/enums/form.enum';
import { RegistrationFormModel } from '../../src/modules/forms/registrationForm.model';
import { RegistrationFormVersionModel } from '../../src/modules/forms/registrationFormVersion.model';

const app = createApp();
const request = supertest(app);

describe('Integration Tests: Custom Registration Form Lifecycle & Version Snapshots', () => {
  let context: any;
  let formId: string;
  let form2Id: string;

  beforeAll(async () => {
    context = await TestFactory.createTenantContext({ tenantName: 'Fitness Hub' });
  });

  it('Step 1: Creates a new draft registration form from the GYM template', async () => {
    const res = await request
      .post('/api/v1/registration-forms')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        name: 'Main Gym Onboarding Form',
        templateType: FormTemplateType.GYM,
        description: 'Primary onboarding form for new gym members'
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('Main Gym Onboarding Form');
    expect(res.body.data.status).toBe(FormStatus.DRAFT);
    expect(res.body.data.currentPublishedVersion).toBe(0);
    expect(res.body.data.fields.length).toBeGreaterThanOrEqual(5);
    expect(res.body.data.publicToken).toBeDefined();

    formId = res.body.data._id;
  });

  it('Step 2: Updates draft fields by appending a custom field', async () => {
    const currentForm = await RegistrationFormModel.findById(formId);
    const updatedFields = [
      ...currentForm!.fields,
      {
        key: 'lockerNumber',
        label: 'Assigned Locker Number',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'e.g. L-102',
        order: 20,
        isSystemField: false
      }
    ];

    const res = await request
      .put(`/api/v1/registration-forms/${formId}`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        description: 'Updated description with locker assignment',
        fields: updatedFields
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.fields.some((f: any) => f.key === 'lockerNumber')).toBe(true);
  });

  it('Step 3: Publishes Version 1 immutable snapshot', async () => {
    const res = await request
      .post(`/api/v1/registration-forms/${formId}/publish`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        title: 'Main Gym Form v1.0',
        description: 'Initial production release of onboarding form'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.form.currentPublishedVersion).toBe(1);
    expect(res.body.data.version.version).toBe(1);

    // Verify snapshot in database
    const version1 = await RegistrationFormVersionModel.findOne({
      tenantId: context.tenant._id,
      formId,
      version: 1
    });
    expect(version1).toBeDefined();
    expect(version1!.title).toBe('Main Gym Form v1.0');
  });

  it('Step 4: Publishes Version 2 snapshot after modifying submit message', async () => {
    await request
      .put(`/api/v1/registration-forms/${formId}`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        submitMessage: 'Welcome to Fitness Hub! See front desk for your member band.'
      });

    const res = await request
      .post(`/api/v1/registration-forms/${formId}/publish`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        title: 'Main Gym Form v2.0'
      });

    expect(res.status).toBe(200);
    expect(res.body.data.version.version).toBe(2);

    // Verify both versions exist
    const versions = await RegistrationFormVersionModel.find({
      tenantId: context.tenant._id,
      formId
    });
    expect(versions).toHaveLength(2);
  });

  it('Step 5: Activates the first form', async () => {
    const res = await request
      .post(`/api/v1/registration-forms/${formId}/activate`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send();

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe(FormStatus.ACTIVE);
  });

  it('Step 6: Creates a second form and activates it, atomically deactivating the first form', async () => {
    // Create second form
    const createRes = await request
      .post('/api/v1/registration-forms')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        name: 'Yoga Studio Registration Form',
        templateType: FormTemplateType.YOGA
      });
    form2Id = createRes.body.data._id;

    // Activate second form
    const activateRes = await request
      .post(`/api/v1/registration-forms/${form2Id}/activate`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send();

    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.status).toBe(FormStatus.ACTIVE);

    // Verify first form was automatically deactivated
    const form1Doc = await RegistrationFormModel.findById(formId);
    expect(form1Doc!.status).toBe(FormStatus.INACTIVE);

    // Verify active form endpoint returns form2
    const activeRes = await request
      .get('/api/v1/registration-forms/active')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString());

    expect(activeRes.status).toBe(200);
    expect(activeRes.body.data.form._id.toString()).toBe(form2Id);
  });

  it('Step 7: Deactivates and archives the inactive form', async () => {
    const archiveRes = await request
      .delete(`/api/v1/registration-forms/${formId}`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString());

    expect(archiveRes.status).toBe(200);
    const archivedDoc = await RegistrationFormModel.findById(formId);
    expect(archivedDoc!.status).toBe(FormStatus.ARCHIVED);
  });
});

