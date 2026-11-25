import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { CustomerStatus, Gender } from '../../src/shared/enums/customerStatus.enum';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

describe('Integration Tests: Customer Management CRUD & Profile Operations', () => {
  let context: any;
  let customerId: string;
  let customerPhone = '9876543210';
  let customerEmail = 'member1@testgym.com';

  beforeAll(async () => {
    context = await TestFactory.createTenantContext({ tenantName: 'Olympus Gym' });
  });

  it('Step 1: Manually creates a new customer profile with full details', async () => {
    const res = await request
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        firstName: 'Rohit',
        lastName: 'Sharma',
        phone: customerPhone,
        email: customerEmail,
        gender: Gender.MALE,
        dateOfBirth: '1995-04-30',
        address: {
          street: '12 Marine Drive',
          city: 'Mumbai',
          state: 'Maharashtra',
          postalCode: '400020'
        },
        emergencyContact: {
          name: 'Anushka Sharma',
          phone: '9876500000',
          relation: 'Spouse'
        },
        customFields: {
          bloodGroup: 'B+',
          fitnessGoal: 'Endurance & Cardio',
          preferredTrainer: 'Vikram Singh'
        }
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.customerCode).toMatch(/^CUST-\d{5}/);
    expect(res.body.data.fullName).toBe('Rohit Sharma');
    expect(res.body.data.status).toBe(CustomerStatus.ACTIVE);
    expect(res.body.data.customFields.bloodGroup).toBe('B+');

    customerId = res.body.data._id;
  });

  it('Step 2: Prevents duplicate customer creation with identical phone number in same tenant', async () => {
    const res = await request
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        firstName: 'Duplicate',
        lastName: 'Phone',
        phone: '+91 98765 43210' // Normalized to the same 10 digits
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe(ErrorCodes.CUSTOMER_DUPLICATE_PHONE);
  });

  it('Step 3: Prevents duplicate customer creation with identical email in same tenant', async () => {
    const res = await request
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        firstName: 'Another',
        lastName: 'Member',
        phone: '9876511111',
        email: 'MEMBER1@TESTGYM.COM' // Normalized case-insensitively
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe(ErrorCodes.CUSTOMER_DUPLICATE_EMAIL);
  });

  it('Step 4: Retrieves paginated customer list and searches by name substring', async () => {
    const res = await request
      .get('/api/v1/customers?page=1&limit=10&search=Rohit')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString());

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].fullName).toBe('Rohit Sharma');
    expect(res.body.meta.pagination.total).toBe(1);
  });

  it('Step 5: Retrieves single customer profile by ID', async () => {
    const res = await request
      .get(`/api/v1/customers/${customerId}`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString());

    expect(res.status).toBe(200);
    expect(res.body.data._id.toString()).toBe(customerId);
    expect(res.body.data.address.city).toBe('Mumbai');
    expect(res.body.data.emergencyContact.name).toBe('Anushka Sharma');
  });

  it('Step 6: Safely updates customer address and appends custom fields', async () => {
    const res = await request
      .put(`/api/v1/customers/${customerId}`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({
        address: {
          city: 'Pune',
          postalCode: '411001'
        },
        customFields: {
          dietaryPreference: 'Vegetarian'
        }
      });

    expect(res.status).toBe(200);
    expect(res.body.data.address.city).toBe('Pune');
    expect(res.body.data.address.street).toBe('12 Marine Drive'); // Preserved existing
    expect(res.body.data.customFields.dietaryPreference).toBe('Vegetarian');
    expect(res.body.data.customFields.bloodGroup).toBe('B+'); // Preserved existing
  });

  it('Step 7: Transitions customer status to INACTIVE and back to ACTIVE', async () => {
    const deactivateRes = await request
      .patch(`/api/v1/customers/${customerId}/status`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({ status: CustomerStatus.INACTIVE });

    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.status).toBe(CustomerStatus.INACTIVE);

    const activateRes = await request
      .patch(`/api/v1/customers/${customerId}/status`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({ status: CustomerStatus.ACTIVE });

    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.status).toBe(CustomerStatus.ACTIVE);
  });

  it('Step 8: Archives customer and ensures exclusion from default customer list', async () => {
    const archiveRes = await request
      .delete(`/api/v1/customers/${customerId}`)
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString());

    expect(archiveRes.status).toBe(200);

    const customerDoc = await CustomerModel.findById(customerId);
    expect(customerDoc!.status).toBe(CustomerStatus.ARCHIVED);
    expect(customerDoc!.archivedAt).toBeDefined();

    // Default list excludes archived customers
    const listRes = await request
      .get('/api/v1/customers')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString());

    expect(listRes.body.data.some((c: any) => c._id.toString() === customerId)).toBe(false);
  });
});

