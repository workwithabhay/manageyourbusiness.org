import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { CustomChargeModel } from '../../src/modules/custom-charges/customCharge.model';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { CustomChargeType, CustomChargeStatus } from '../../src/shared/enums/customCharge.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

describe('Integration: Membership Plans & Custom Charges Modules', () => {
  let contextA: any;
  let contextB: any;

  beforeAll(async () => {
    contextA = await TestFactory.createTenantContext({ tenantName: 'Fitness Arena A' });
    contextB = await TestFactory.createTenantContext({ tenantName: 'Fitness Arena B' });
  });

  describe('Membership Plans Management', () => {
    let createdPlanId: string;

    it('Step 1: Creates a new membership plan with benefits and branch restriction', async () => {
      const res = await request
        .post('/api/v1/membership-plans')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          name: 'Gold Annual Pass',
          code: 'GOLD-ANNUAL',
          description: 'Full gym and spa access for 1 year',
          category: 'FITNESS',
          duration: 1,
          durationUnit: PlanDurationUnit.YEARS,
          price: 1800000, // 18,000 INR in paise
          currency: 'INR',
          includedBenefits: ['Unlimited Gym', 'Free Spa Weekend', 'Locker Room'],
          applicableBranchIds: [contextA.branch._id.toString()]
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Gold Annual Pass');
      expect(res.body.data.code).toBe('GOLD-ANNUAL');
      expect(res.body.data.price).toBe(1800000);
      expect(res.body.data.durationUnit).toBe(PlanDurationUnit.YEARS);
      expect(res.body.data.includedBenefits).toHaveLength(3);

      createdPlanId = res.body.data._id;
    });

    it('Step 2: Rejects duplicate plan name within same tenant', async () => {
      const res = await request
        .post('/api/v1/membership-plans')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          name: 'gold annual pass', // case-insensitive duplicate
          duration: 6,
          durationUnit: PlanDurationUnit.MONTHS,
          price: 1000000
        });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ErrorCodes.RESOURCE_CONFLICT);
    });

    it('Step 3: Allows same plan name in different tenant (Tenant B)', async () => {
      const res = await request
        .post('/api/v1/membership-plans')
        .set('Authorization', `Bearer ${contextB.accessToken}`)
        .set('x-tenant-id', contextB.tenant._id.toString())
        .send({
          name: 'Gold Annual Pass',
          duration: 1,
          durationUnit: PlanDurationUnit.YEARS,
          price: 2000000
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Gold Annual Pass');
    });

    it('Step 4: Retrieves paginated plans with category and search filter', async () => {
      const res = await request
        .get('/api/v1/membership-plans?search=Gold&page=1&limit=10')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Gold Annual Pass');
      expect(res.body.meta.pagination.total).toBe(1);
    });

    it('Step 5: Updates plan price and description', async () => {
      const res = await request
        .put(`/api/v1/membership-plans/${createdPlanId}`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          price: 1950000, // Updated to 19,500 INR
          description: 'Updated description with premium amenities'
        });

      expect(res.status).toBe(200);
      expect(res.body.data.price).toBe(1950000);
      expect(res.body.data.description).toBe('Updated description with premium amenities');
    });

    it('Step 6: Prevents cross-tenant access to plan details', async () => {
      const res = await request
        .get(`/api/v1/membership-plans/${createdPlanId}`)
        .set('Authorization', `Bearer ${contextB.accessToken}`)
        .set('x-tenant-id', contextB.tenant._id.toString());

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ErrorCodes.PLAN_NOT_FOUND);
    });

    it('Step 7: Archives a plan and blocks further modifications', async () => {
      const archiveRes = await request
        .delete(`/api/v1/membership-plans/${createdPlanId}`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(archiveRes.status).toBe(200);
      expect(archiveRes.body.data.status).toBe(PlanStatus.ARCHIVED);

      // Attempt update on archived plan
      const updateRes = await request
        .put(`/api/v1/membership-plans/${createdPlanId}`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({ price: 2100000 });

      expect(updateRes.status).toBe(400);
      expect(updateRes.body.message).toContain('Archived membership plans cannot be modified');
    });
  });

  describe('Custom Charges Management', () => {
    let createdChargeId: string;

    it('Step 1: Creates a custom charge (One-time Admission Fee)', async () => {
      const res = await request
        .post('/api/v1/custom-charges')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          name: 'Admission & Kit Fee',
          description: 'One-time registration kit and ID card',
          amount: 150000, // 1,500 INR
          type: CustomChargeType.ONE_TIME,
          isTaxable: true
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Admission & Kit Fee');
      expect(res.body.data.amount).toBe(150000);
      expect(res.body.data.type).toBe(CustomChargeType.ONE_TIME);
      expect(res.body.data.isTaxable).toBe(true);

      createdChargeId = res.body.data._id;
    });

    it('Step 2: Rejects duplicate custom charge name within same tenant', async () => {
      const res = await request
        .post('/api/v1/custom-charges')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          name: 'Admission & Kit Fee',
          amount: 200000,
          type: CustomChargeType.ONE_TIME
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe(ErrorCodes.RESOURCE_CONFLICT);
    });

    it('Step 3: Lists custom charges with pagination', async () => {
      const res = await request
        .get('/api/v1/custom-charges?page=1&limit=10')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Admission & Kit Fee');
    });

    it('Step 4: Updates custom charge amount', async () => {
      const res = await request
        .put(`/api/v1/custom-charges/${createdChargeId}`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          amount: 180000
        });

      expect(res.status).toBe(200);
      expect(res.body.data.amount).toBe(180000);
    });

    it('Step 5: Deactivates custom charge', async () => {
      const res = await request
        .delete(`/api/v1/custom-charges/${createdChargeId}`)
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(CustomChargeStatus.INACTIVE);
    });
  });
});

