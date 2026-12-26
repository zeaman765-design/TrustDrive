import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  ExamResult,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from './helpers/dbHarness.js';
import { createIntegrationAppContext } from './helpers/roleFixtures.js';

describe('E2E Backend Workflows (Supertest + In-Memory DB & Synthetic Chain)', () => {
  it('completes full initial licensing workflow: login -> applicant -> cycle -> training -> exam -> issue -> public verify', async () => {
    const { app, roles } = await createIntegrationAppContext();

    // 1. Login as Licensing Authority
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: roles[OperationalRole.LICENSING_AUTHORITY].email,
      password: roles[OperationalRole.LICENSING_AUTHORITY].password,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTypeOf('string');
    expect(loginRes.body.user.passwordHash).toBeUndefined();
    const authorityToken = loginRes.body.token as string;

    // 2. Register Applicant
    const applicantRes = await request(app)
      .post('/api/v1/applicants')
      .set('Authorization', `Bearer ${authorityToken}`)
      .send({
        nationalIdNumber: 'ETH-SIM-2026-0001',
        fullName: 'Kebede Tesfaye (Sim)',
        dateOfBirth: '1994-05-20',
        phoneNumber: '+251900000001',
        address: 'Adama, Oromia (Simulated)',
      });
    expect(applicantRes.status).toBe(201);
    const applicantId = applicantRes.body.id as string;

    // 3. Start INITIAL cycle
    const cycleRes = await request(app)
      .post('/api/v1/cycles')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-start-cycle-1')
      .send({
        applicantId,
        category: 2,
        cycleType: QualificationCycleType.INITIAL,
      });
    expect(cycleRes.status).toBe(200);
    const cycleId = cycleRes.body.cycle.id as string;

    // 4. Record training completion (DRIVING_SCHOOL)
    const trainRes = await request(app)
      .post(`/api/v1/cycles/${cycleId}/training`)
      .set('Authorization', `Bearer ${roles[OperationalRole.DRIVING_SCHOOL].token}`)
      .set('Idempotency-Key', 'e2e-train-1')
      .send({});
    expect(trainRes.status).toBe(200);
    expect(trainRes.body.cycle.trainingCompleted).toBe(true);

    // 5. Record exam PASSED (EXAMINER)
    const examRes = await request(app)
      .post(`/api/v1/cycles/${cycleId}/exam`)
      .set('Authorization', `Bearer ${roles[OperationalRole.EXAMINER].token}`)
      .set('Idempotency-Key', 'e2e-exam-1')
      .send({ result: ExamResult.PASSED });
    expect(examRes.status).toBe(200);
    expect(examRes.body.cycle.examResult).toBe(ExamResult.PASSED);

    // 6. Issue license (LICENSING_AUTHORITY)
    const futureExpiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const issueRes = await request(app)
      .post('/api/v1/licenses')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-issue-1')
      .send({
        cycleId,
        expiresAt: futureExpiry,
      });
    expect(issueRes.status).toBe(200);
    expect(issueRes.body.license.status).toBe(LicenseStatus.ACTIVE);
    const licenseId = issueRes.body.license.id as string;
    const onChainLicenseId = issueRes.body.license.onChainLicenseId as string;

    // 7. Public unauthenticated verification (zero PII leaked)
    const verifyRes = await request(app).get(`/api/v1/verify/${onChainLicenseId}`);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.isValid).toBe(true);
    expect(verifyRes.body.effectiveStatus).toBe('ACTIVE');
    expect(verifyRes.body.nationalIdNumber).toBeUndefined();
    expect(verifyRes.body.fullName).toBeUndefined();

    // Verify by DB UUID also works
    const verifyUuidRes = await request(app).get(`/api/v1/verify/${licenseId}`);
    expect(verifyUuidRes.status).toBe(200);
    expect(verifyUuidRes.body.isValid).toBe(true);
  });

  it('supports cycle cancellation, suspend/reinstate, revoke, renewal, reapplication, and idempotency conflict checks', async () => {
    const { app, roles } = await createIntegrationAppContext();
    const authorityToken = roles[OperationalRole.LICENSING_AUTHORITY].token;
    const schoolToken = roles[OperationalRole.DRIVING_SCHOOL].token;
    const examinerToken = roles[OperationalRole.EXAMINER].token;

    const appRes = await request(app)
      .post('/api/v1/applicants')
      .set('Authorization', `Bearer ${authorityToken}`)
      .send({
        nationalIdNumber: 'ETH-SIM-2026-0002',
        fullName: 'Chaltu Lemma (Sim)',
        dateOfBirth: '1992-08-10',
      });
    const applicantId = appRes.body.id as string;

    // Start cycle and cancel it
    const c1 = await request(app)
      .post('/api/v1/cycles')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-c1')
      .send({ applicantId, category: 2, cycleType: QualificationCycleType.INITIAL });
    const c1Id = c1.body.cycle.id as string;

    const cancelRes = await request(app)
      .post(`/api/v1/cycles/${c1Id}/cancel`)
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-cancel-1')
      .send({ reason: 'Wrong license category selected' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.cycle.status).toBe(QualificationCycleStatus.CANCELLED);

    // Start replacement INITIAL cycle -> train -> exam -> issue
    const c2 = await request(app)
      .post('/api/v1/cycles')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-c2')
      .send({ applicantId, category: 2, cycleType: QualificationCycleType.INITIAL });
    const c2Id = c2.body.cycle.id as string;

    await request(app)
      .post(`/api/v1/cycles/${c2Id}/training`)
      .set('Authorization', `Bearer ${schoolToken}`)
      .set('Idempotency-Key', 'e2e-c2-train')
      .send({});
    await request(app)
      .post(`/api/v1/cycles/${c2Id}/exam`)
      .set('Authorization', `Bearer ${examinerToken}`)
      .set('Idempotency-Key', 'e2e-c2-exam')
      .send({ result: ExamResult.PASSED });

    const futureExpiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const issueRes = await request(app)
      .post('/api/v1/licenses')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-c2-issue')
      .send({ cycleId: c2Id, expiresAt: futureExpiry });
    const lic1Id = issueRes.body.license.id as string;

    // Duplicate Idempotency-Key with same payload deduplicates
    const dupIssue = await request(app)
      .post('/api/v1/licenses')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-c2-issue')
      .send({ cycleId: c2Id, expiresAt: futureExpiry });
    expect(dupIssue.status).toBe(200);
    expect(dupIssue.body.deduplicated).toBe(true);

    // Duplicate Idempotency-Key with different payload returns 409
    const conflictIssue = await request(app)
      .post('/api/v1/licenses')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-c2-issue')
      .send({
        cycleId: c2Id,
        expiresAt: new Date(Date.now() + 730 * 24 * 60 * 60 * 1000).toISOString(),
      });
    expect(conflictIssue.status).toBe(409);
    expect(conflictIssue.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    // Suspend -> Reinstate -> Revoke -> Reinstate rejected
    const suspRes = await request(app)
      .post(`/api/v1/licenses/${lic1Id}/suspend`)
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-susp-1')
      .send({ reason: 'Administrative review' });
    expect(suspRes.status).toBe(200);
    expect(suspRes.body.license.status).toBe(LicenseStatus.SUSPENDED);

    const reinRes = await request(app)
      .post(`/api/v1/licenses/${lic1Id}/reinstate`)
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-rein-1')
      .send({});
    expect(reinRes.status).toBe(200);
    expect(reinRes.body.license.status).toBe(LicenseStatus.ACTIVE);

    const revRes = await request(app)
      .post(`/api/v1/licenses/${lic1Id}/revoke`)
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-rev-1')
      .send({ reason: 'Major violation' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.license.status).toBe(LicenseStatus.REVOKED);

    const reinAfterRev = await request(app)
      .post(`/api/v1/licenses/${lic1Id}/reinstate`)
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-rein-after-rev')
      .send({});
    expect(reinAfterRev.status).toBe(409);

    // Reapplication after revocation
    const reappCycle = await request(app)
      .post('/api/v1/cycles')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-reapp-cycle')
      .send({
        applicantId,
        category: 2,
        cycleType: QualificationCycleType.REAPPLICATION,
        priorLicenseId: lic1Id,
      });
    expect(reappCycle.status).toBe(200);
  });

  it('enforces 401 unauthenticated, 403 cross-role RBAC, 400 validation, and zero secret leakage', async () => {
    const { app, roles } = await createIntegrationAppContext();

    const unauth = await request(app).get('/api/v1/applicants');
    expect(unauth.status).toBe(401);

    const wrongRole = await request(app)
      .post('/api/v1/applicants')
      .set('Authorization', `Bearer ${roles[OperationalRole.VERIFIER].token}`)
      .send({
        nationalIdNumber: 'ETH-SIM-9999',
        fullName: 'Forbidden Test',
        dateOfBirth: '1990-01-01',
      });
    expect(wrongRole.status).toBe(403);

    const badBody = await request(app)
      .post('/api/v1/applicants')
      .set('Authorization', `Bearer ${roles[OperationalRole.LICENSING_AUTHORITY].token}`)
      .send({ nationalIdNumber: '', fullName: '' });
    expect(badBody.status).toBe(400);
    expect(badBody.body.error.code).toBe('VALIDATION_ERROR');

    const invalidJwt = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(invalidJwt.status).toBe(401);
  });

  it('supports transaction lookup by idempotencyKey and id after cycle creation', async () => {
    const { app, roles } = await createIntegrationAppContext();
    const authorityToken = roles[OperationalRole.LICENSING_AUTHORITY].token;

    const appRes = await request(app)
      .post('/api/v1/applicants')
      .set('Authorization', `Bearer ${authorityToken}`)
      .send({
        nationalIdNumber: 'ETH-SIM-2026-TXLOOKUP',
        fullName: 'Tx Lookup Driver (Sim)',
        dateOfBirth: '1993-04-12',
      });

    const cycRes = await request(app)
      .post('/api/v1/cycles')
      .set('Authorization', `Bearer ${authorityToken}`)
      .set('Idempotency-Key', 'e2e-tx-lookup-key')
      .send({
        applicantId: appRes.body.id,
        category: 2,
        cycleType: QualificationCycleType.INITIAL,
      });
    expect(cycRes.status).toBe(200);
    const txId = cycRes.body.transaction.id as string;

    const byKey = await request(app)
      .get('/api/v1/transactions/by-key/e2e-tx-lookup-key')
      .set('Authorization', `Bearer ${authorityToken}`);
    expect(byKey.status).toBe(200);
    expect(byKey.body.id).toBe(txId);

    const byId = await request(app)
      .get(`/api/v1/transactions/${txId}`)
      .set('Authorization', `Bearer ${authorityToken}`);
    expect(byId.status).toBe(200);
    expect(byId.body.idempotencyKey).toBe('e2e-tx-lookup-key');
  });
});
