import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

describe("TrustDriveLicensing", function () {
  const CATEGORY_AUTO = 2;
  const CATEGORY_HEAVY = 5;
  const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

  const ExamStatus = {
    NOT_TAKEN: 0n,
    FAILED: 1n,
    PASSED: 2n,
  };

  const LicenseStatus = {
    NONE: 0n,
    ACTIVE: 1n,
    SUSPENDED: 2n,
    REVOKED: 3n,
  };

  const EffectiveStatus = {
    NONE: 0n,
    ACTIVE: 1n,
    EXPIRED: 2n,
    SUSPENDED: 3n,
    REVOKED: 4n,
  };

  const CycleType = {
    NONE: 0n,
    INITIAL: 1n,
    RENEWAL: 2n,
    REAPPLICATION: 3n,
  };

  async function deployFixture() {
    const [admin, school, examiner, authority, verifier, outsider] =
      await ethers.getSigners();

    const licensing = await ethers.deployContract("TrustDriveLicensing");

    const DRIVING_SCHOOL_ROLE = await licensing.DRIVING_SCHOOL_ROLE();
    const EXAMINER_ROLE = await licensing.EXAMINER_ROLE();
    const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();
    const VERIFIER_ROLE = await licensing.VERIFIER_ROLE();

    await licensing.grantRole(DRIVING_SCHOOL_ROLE, school.address);
    await licensing.grantRole(EXAMINER_ROLE, examiner.address);
    await licensing.grantRole(LICENSING_AUTHORITY_ROLE, authority.address);
    await licensing.grantRole(VERIFIER_ROLE, verifier.address);

    const applicantId = ethers.keccak256(ethers.toUtf8Bytes("applicant-001"));
    const licenseId = ethers.keccak256(ethers.toUtf8Bytes("license-001"));

    return {
      licensing,
      admin,
      school,
      examiner,
      authority,
      verifier,
      outsider,
      applicantId,
      licenseId,
    };
  }

  async function latestTimestamp(): Promise<bigint> {
    const block = await ethers.provider.getBlock("latest");
    if (!block) throw new Error("Failed to fetch latest block");
    return BigInt(block.timestamp);
  }

  describe("Roles & Access Control", function () {
    it("Should grant DEFAULT_ADMIN_ROLE to the deployer", async function () {
      const { licensing, admin, outsider } = await deployFixture();
      const DEFAULT_ADMIN_ROLE = await licensing.DEFAULT_ADMIN_ROLE();

      expect(await licensing.hasRole(DEFAULT_ADMIN_ROLE, admin.address)).to.equal(true);
      expect(await licensing.hasRole(DEFAULT_ADMIN_ROLE, outsider.address)).to.equal(false);
    });

    it("Should enforce role assignments and reject unauthorized access", async function () {
      const { licensing, outsider, applicantId, licenseId } = await deployFixture();
      const DRIVING_SCHOOL_ROLE = await licensing.DRIVING_SCHOOL_ROLE();
      const EXAMINER_ROLE = await licensing.EXAMINER_ROLE();
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();
      const VERIFIER_ROLE = await licensing.VERIFIER_ROLE();

      await expect(
        licensing.connect(outsider).recordTrainingCompletion(applicantId, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, DRIVING_SCHOOL_ROLE);

      await expect(
        licensing.connect(outsider).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, EXAMINER_ROLE);

      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await expect(
        licensing.connect(outsider).issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, LICENSING_AUTHORITY_ROLE);

      await expect(licensing.connect(outsider).logVerification(licenseId))
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, VERIFIER_ROLE);
    });

    it("Should reject unauthorized calls to suspend, reinstate, and revoke licenses", async function () {
      const { licensing, outsider, licenseId } = await deployFixture();
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();

      await expect(licensing.connect(outsider).suspendLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, LICENSING_AUTHORITY_ROLE);

      await expect(licensing.connect(outsider).reinstateLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, LICENSING_AUTHORITY_ROLE);

      await expect(licensing.connect(outsider).revokeLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, LICENSING_AUTHORITY_ROLE);
    });

    it("Should prevent a revoked role from continuing to perform restricted actions", async function () {
      const {
        licensing,
        admin,
        school,
        examiner,
        authority,
        verifier,
        applicantId,
        licenseId,
      } = await deployFixture();

      const DRIVING_SCHOOL_ROLE = await licensing.DRIVING_SCHOOL_ROLE();
      const EXAMINER_ROLE = await licensing.EXAMINER_ROLE();
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();
      const VERIFIER_ROLE = await licensing.VERIFIER_ROLE();

      await licensing.connect(admin).revokeRole(DRIVING_SCHOOL_ROLE, school.address);
      await licensing.connect(admin).revokeRole(EXAMINER_ROLE, examiner.address);
      await licensing.connect(admin).revokeRole(LICENSING_AUTHORITY_ROLE, authority.address);
      await licensing.connect(admin).revokeRole(VERIFIER_ROLE, verifier.address);

      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(school.address, DRIVING_SCHOOL_ROLE);

      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(examiner.address, EXAMINER_ROLE);

      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await expect(
        licensing.connect(authority).issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(authority.address, LICENSING_AUTHORITY_ROLE);

      await expect(licensing.connect(verifier).logVerification(licenseId))
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(verifier.address, VERIFIER_ROLE);
    });

    it("Should reject unauthorized grantRole calls from non-admin accounts", async function () {
      const { licensing, outsider } = await deployFixture();
      const DEFAULT_ADMIN_ROLE = await licensing.DEFAULT_ADMIN_ROLE();
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();

      await expect(
        licensing.connect(outsider).grantRole(LICENSING_AUTHORITY_ROLE, outsider.address),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, DEFAULT_ADMIN_ROLE);

      expect(await licensing.hasRole(LICENSING_AUTHORITY_ROLE, outsider.address)).to.equal(false);
    });

    it("Should reject unauthorized revokeRole calls from non-admin accounts", async function () {
      const { licensing, authority, outsider } = await deployFixture();
      const DEFAULT_ADMIN_ROLE = await licensing.DEFAULT_ADMIN_ROLE();
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();

      await expect(
        licensing.connect(outsider).revokeRole(LICENSING_AUTHORITY_ROLE, authority.address),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, DEFAULT_ADMIN_ROLE);

      expect(await licensing.hasRole(LICENSING_AUTHORITY_ROLE, authority.address)).to.equal(true);
    });
  });

  describe("Training Verification", function () {
    it("Should allow an authorized driving school to record training completion", async function () {
      const { licensing, school, authority, applicantId } = await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await expect(licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO))
        .to.emit(licensing, "TrainingCompleted");

      const [completed, recordedSchool, completedAt] = await licensing.getTrainingRecord(
        applicantId,
        CATEGORY_AUTO,
      );
      expect(completed).to.equal(true);
      expect(recordedSchool).to.equal(school.address);
      expect(completedAt).to.be.greaterThan(0n);
    });

    it("Should reject zero applicant ID, invalid category, and duplicate training", async function () {
      const { licensing, school, authority, applicantId } = await deployFixture();

      await expect(
        licensing.connect(school).recordTrainingCompletion(ethers.ZeroHash, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "InvalidApplicantId");

      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, 0),
      ).to.be.revertedWithCustomError(licensing, "InvalidCategory");

      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, 99),
      ).to.be.revertedWithCustomError(licensing, "InvalidCategory");

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);

      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "TrainingAlreadyCompleted")
        .withArgs(applicantId, CATEGORY_AUTO);
    });

    it("Should accept MIN_CATEGORY and MAX_CATEGORY and reject out-of-range boundaries", async function () {
      const { licensing, school, authority, applicantId } = await deployFixture();
      const minCat = Number(await licensing.MIN_CATEGORY());
      const maxCat = Number(await licensing.MAX_CATEGORY());

      await licensing.connect(authority).startInitialCycle(applicantId, minCat);
      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, minCat),
      ).to.emit(licensing, "TrainingCompleted");

      await licensing.connect(authority).startInitialCycle(applicantId, maxCat);
      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, maxCat),
      ).to.emit(licensing, "TrainingCompleted");

      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, maxCat + 1),
      )
        .to.be.revertedWithCustomError(licensing, "InvalidCategory")
        .withArgs(maxCat + 1);
    });

    it("Should handle different license categories independently for the same applicant", async function () {
      const { licensing, school, examiner, authority, applicantId, licenseId } =
        await deployFixture();
      const minCat = Number(await licensing.MIN_CATEGORY());

      // Complete training and pass exam in category 1 (minCat)
      await licensing.connect(authority).startInitialCycle(applicantId, minCat);
      await licensing.connect(school).recordTrainingCompletion(applicantId, minCat);
      await licensing.connect(examiner).recordExamResult(applicantId, minCat, ExamStatus.PASSED);

      // Category 2 (CATEGORY_AUTO) remains untrained and NOT_TAKEN
      const [cat2Trained] = await licensing.getTrainingRecord(applicantId, CATEGORY_AUTO);
      const [cat2Exam] = await licensing.getExamRecord(applicantId, CATEGORY_AUTO);
      expect(cat2Trained).to.equal(false);
      expect(cat2Exam).to.equal(ExamStatus.NOT_TAKEN);

      // Even after starting category 2's cycle, category 1 credentials do not satisfy category 2
      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      )
        .to.be.revertedWithCustomError(licensing, "TrainingNotCompleted")
        .withArgs(applicantId, CATEGORY_AUTO);

      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await expect(
        licensing.connect(authority).issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "TrainingNotCompleted")
        .withArgs(applicantId, CATEGORY_AUTO);

      // Applicant can independently complete category 2 and receive a separate license
      const licenseIdCat2 = ethers.keccak256(ethers.toUtf8Bytes("license-cat2"));
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      await licensing.connect(authority).issueLicense(licenseId, applicantId, futureExpiry, minCat);
      await licensing
        .connect(authority)
        .issueLicense(licenseIdCat2, applicantId, futureExpiry, CATEGORY_AUTO);

      const [valid1, , , , , cat1] = await licensing.verifyLicense(licenseId);
      const [valid2, , , , , cat2] = await licensing.verifyLicense(licenseIdCat2);
      expect(valid1).to.equal(true);
      expect(cat1).to.equal(minCat);
      expect(valid2).to.equal(true);
      expect(cat2).to.equal(CATEGORY_AUTO);
    });
  });

  describe("Examination Records", function () {
    it("Should reject examination before training completion", async function () {
      const { licensing, examiner, authority, applicantId } = await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      )
        .to.be.revertedWithCustomError(licensing, "TrainingNotCompleted")
        .withArgs(applicantId, CATEGORY_AUTO);
    });

    it("Should allow FAILED examination and subsequent retake to PASSED", async function () {
      const { licensing, school, examiner, authority, applicantId } = await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);

      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.FAILED),
      ).to.emit(licensing, "ExamResultRecorded");

      let [status] = await licensing.getExamRecord(applicantId, CATEGORY_AUTO);
      expect(status).to.equal(ExamStatus.FAILED);

      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      ).to.emit(licensing, "ExamResultRecorded");

      [status] = await licensing.getExamRecord(applicantId, CATEGORY_AUTO);
      expect(status).to.equal(ExamStatus.PASSED);
    });

    it("Should prevent overwriting a PASSED exam result or recording NOT_TAKEN", async function () {
      const { licensing, school, examiner, authority, applicantId } = await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);

      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.NOT_TAKEN),
      ).to.be.revertedWithCustomError(licensing, "InvalidExamResult");

      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.FAILED),
      )
        .to.be.revertedWithCustomError(licensing, "ExamAlreadyPassed")
        .withArgs(applicantId, CATEGORY_AUTO);
    });

    it("Should prevent changing exam result after a license has been issued", async function () {
      const { licensing, school, examiner, authority, applicantId, licenseId } =
        await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await licensing
        .connect(authority)
        .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO);

      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.FAILED),
      )
        .to.be.revertedWithCustomError(licensing, "ApplicantAlreadyLicensed")
        .withArgs(applicantId, CATEGORY_AUTO);
    });
  });

  describe("License Issuance", function () {
    it("Should issue a license when training and PASSED exam requirements are met", async function () {
      const { licensing, school, examiner, authority, applicantId, licenseId } =
        await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);

      await expect(
        licensing
          .connect(authority)
          .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      ).to.emit(licensing, "LicenseIssued");

      const [isValid, effectiveStatus, issuedAt, expiresAt, issuer, category] =
        await licensing.verifyLicense(licenseId);

      expect(isValid).to.equal(true);
      expect(effectiveStatus).to.equal(EffectiveStatus.ACTIVE);
      expect(issuedAt).to.be.greaterThan(0n);
      expect(expiresAt).to.equal(futureExpiry);
      expect(issuer).to.equal(authority.address);
      expect(category).to.equal(CATEGORY_AUTO);
    });

    it("Should reject issuance if training or exam prerequisites are missing", async function () {
      const { licensing, school, examiner, authority, applicantId, licenseId } =
        await deployFixture();
      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await expect(
        licensing
          .connect(authority)
          .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "TrainingNotCompleted");

      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);

      await expect(
        licensing
          .connect(authority)
          .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "ExamNotPassed");

      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.FAILED);

      await expect(
        licensing
          .connect(authority)
          .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "ExamNotPassed");
    });

    it("Should reject zero IDs, invalid expiration dates, and duplicate license IDs", async function () {
      const { licensing, school, examiner, authority, applicantId, licenseId } =
        await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const now = await latestTimestamp();
      const futureExpiry = now + BigInt(ONE_YEAR_SECONDS);

      await expect(
        licensing
          .connect(authority)
          .issueLicense(ethers.ZeroHash, applicantId, futureExpiry, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "InvalidLicenseId");

      await expect(
        licensing
          .connect(authority)
          .issueLicense(licenseId, ethers.ZeroHash, futureExpiry, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "InvalidApplicantId");

      await expect(
        licensing
          .connect(authority)
          .issueLicense(licenseId, applicantId, now, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "InvalidExpirationTimestamp");

      await licensing
        .connect(authority)
        .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO);

      const secondApplicant = ethers.keccak256(ethers.toUtf8Bytes("applicant-002"));
      await licensing.connect(authority).startInitialCycle(secondApplicant, CATEGORY_HEAVY);
      await licensing.connect(school).recordTrainingCompletion(secondApplicant, CATEGORY_HEAVY);
      await licensing.connect(examiner).recordExamResult(secondApplicant, CATEGORY_HEAVY, ExamStatus.PASSED);

      await expect(
        licensing
          .connect(authority)
          .issueLicense(licenseId, secondApplicant, futureExpiry, CATEGORY_HEAVY),
      )
        .to.be.revertedWithCustomError(licensing, "LicenseAlreadyExists")
        .withArgs(licenseId);
    });

    it("Should reject issuing a second license for the same applicant and category", async function () {
      const { licensing, school, examiner, authority, applicantId, licenseId } =
        await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await licensing
        .connect(authority)
        .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO);

      const duplicateApplicantLicenseId = ethers.keccak256(
        ethers.toUtf8Bytes("license-duplicate-for-same-applicant"),
      );
      await expect(
        licensing
          .connect(authority)
          .issueLicense(duplicateApplicantLicenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "ApplicantAlreadyLicensed")
        .withArgs(applicantId, CATEGORY_AUTO);
    });

    it("Should allow different applicants to receive distinct licenses with accurate metadata", async function () {
      const { licensing, school, examiner, authority, applicantId, licenseId } =
        await deployFixture();

      const applicant2 = ethers.keccak256(ethers.toUtf8Bytes("applicant-002"));
      const license2 = ethers.keccak256(ethers.toUtf8Bytes("license-002"));

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      await licensing.connect(authority).startInitialCycle(applicant2, CATEGORY_HEAVY);
      await licensing.connect(school).recordTrainingCompletion(applicant2, CATEGORY_HEAVY);
      await licensing.connect(examiner).recordExamResult(applicant2, CATEGORY_HEAVY, ExamStatus.PASSED);

      const expiry1 = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      const expiry2 = expiry1 + 86400n;

      const tx1 = await licensing
        .connect(authority)
        .issueLicense(licenseId, applicantId, expiry1, CATEGORY_AUTO);
      const receipt1 = await tx1.wait();
      const block1 = await ethers.provider.getBlock(receipt1!.blockNumber);

      const tx2 = await licensing
        .connect(authority)
        .issueLicense(license2, applicant2, expiry2, CATEGORY_HEAVY);
      const receipt2 = await tx2.wait();
      const block2 = await ethers.provider.getBlock(receipt2!.blockNumber);

      const [v1, s1, issuedAt1, exp1, issuer1, cat1] = await licensing.verifyLicense(licenseId);
      expect(v1).to.equal(true);
      expect(s1).to.equal(EffectiveStatus.ACTIVE);
      expect(issuedAt1).to.equal(BigInt(block1!.timestamp));
      expect(exp1).to.equal(expiry1);
      expect(issuer1).to.equal(authority.address);
      expect(cat1).to.equal(CATEGORY_AUTO);

      const [v2, s2, issuedAt2, exp2, issuer2, cat2] = await licensing.verifyLicense(license2);
      expect(v2).to.equal(true);
      expect(s2).to.equal(EffectiveStatus.ACTIVE);
      expect(issuedAt2).to.equal(BigInt(block2!.timestamp));
      expect(exp2).to.equal(expiry2);
      expect(issuer2).to.equal(authority.address);
      expect(cat2).to.equal(CATEGORY_HEAVY);
    });
  });

  describe("License Status Management & Expiration", function () {
    async function issueActiveLicenseFixture() {
      const ctx = await deployFixture();
      await ctx.licensing
        .connect(ctx.authority)
        .startInitialCycle(ctx.applicantId, CATEGORY_AUTO);
      await ctx.licensing
        .connect(ctx.school)
        .recordTrainingCompletion(ctx.applicantId, CATEGORY_AUTO);
      await ctx.licensing
        .connect(ctx.examiner)
        .recordExamResult(ctx.applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await ctx.licensing
        .connect(ctx.authority)
        .issueLicense(ctx.licenseId, ctx.applicantId, futureExpiry, CATEGORY_AUTO);

      return { ...ctx, futureExpiry };
    }

    it("Should suspend and reinstate an active non-expired license", async function () {
      const { licensing, authority, licenseId } = await issueActiveLicenseFixture();

      await expect(licensing.connect(authority).suspendLicense(licenseId))
        .to.emit(licensing, "LicenseStatusChanged");

      let [isValid, effectiveStatus] = await licensing.verifyLicense(licenseId);
      expect(isValid).to.equal(false);
      expect(effectiveStatus).to.equal(EffectiveStatus.SUSPENDED);

      await expect(licensing.connect(authority).suspendLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "InvalidStatusTransition")
        .withArgs(licenseId, LicenseStatus.SUSPENDED, LicenseStatus.SUSPENDED);

      await expect(licensing.connect(authority).reinstateLicense(licenseId))
        .to.emit(licensing, "LicenseStatusChanged");

      [isValid, effectiveStatus] = await licensing.verifyLicense(licenseId);
      expect(isValid).to.equal(true);
      expect(effectiveStatus).to.equal(EffectiveStatus.ACTIVE);
    });

    it("Should permanently revoke a license and prevent reinstatement", async function () {
      const { licensing, authority, licenseId } = await issueActiveLicenseFixture();

      await expect(licensing.connect(authority).revokeLicense(licenseId))
        .to.emit(licensing, "LicenseStatusChanged");

      const [isValid, effectiveStatus] = await licensing.verifyLicense(licenseId);
      expect(isValid).to.equal(false);
      expect(effectiveStatus).to.equal(EffectiveStatus.REVOKED);

      await expect(licensing.connect(authority).reinstateLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "LicenseAlreadyRevoked")
        .withArgs(licenseId);

      await expect(licensing.connect(authority).suspendLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "LicenseAlreadyRevoked")
        .withArgs(licenseId);

      await expect(licensing.connect(authority).revokeLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "LicenseAlreadyRevoked")
        .withArgs(licenseId);
    });

    it("Should mark a license EXPIRED after expiresAt and prevent reinstatement of expired licenses", async function () {
      const { licensing, authority, licenseId } = await issueActiveLicenseFixture();

      // Suspend before expiration, then advance time past expiration
      await licensing.connect(authority).suspendLicense(licenseId);

      await ethers.provider.send("evm_increaseTime", [ONE_YEAR_SECONDS + 10]);
      await ethers.provider.send("evm_mine", []);

      await expect(licensing.connect(authority).reinstateLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "LicenseExpired");

      // Also test an ACTIVE license becoming EXPIRED naturally by timestamp
      const applicant2 = ethers.keccak256(ethers.toUtf8Bytes("applicant-002"));
      const license2 = ethers.keccak256(ethers.toUtf8Bytes("license-002"));
      const ctx = await issueActiveLicenseFixture();
      const expiry2 = (await latestTimestamp()) + 100n;
      await ctx.licensing.connect(ctx.authority).startInitialCycle(applicant2, CATEGORY_AUTO);
      await ctx.licensing.connect(ctx.school).recordTrainingCompletion(applicant2, CATEGORY_AUTO);
      await ctx.licensing
        .connect(ctx.examiner)
        .recordExamResult(applicant2, CATEGORY_AUTO, ExamStatus.PASSED);
      await ctx.licensing
        .connect(ctx.authority)
        .issueLicense(license2, applicant2, expiry2, CATEGORY_AUTO);

      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);

      const [isValid, effectiveStatus] = await ctx.licensing.verifyLicense(license2);
      expect(isValid).to.equal(false);
      expect(effectiveStatus).to.equal(EffectiveStatus.EXPIRED);
    });

    it("Should allow public read-only verification without PII and optional verifier logging", async function () {
      const { licensing, verifier, outsider, licenseId } = await issueActiveLicenseFixture();

      const result = await licensing.connect(outsider).verifyLicense(licenseId);
      expect(result.length).to.equal(6);
      expect(result[0]).to.equal(true);
      expect(result[1]).to.equal(EffectiveStatus.ACTIVE);

      // Unknown license returns NONE and invalid
      const unknownId = ethers.keccak256(ethers.toUtf8Bytes("unknown-license"));
      const [unknownValid, unknownStatus] = await licensing.connect(outsider).verifyLicense(unknownId);
      expect(unknownValid).to.equal(false);
      expect(unknownStatus).to.equal(EffectiveStatus.NONE);

      // Optional on-chain audit log by authorized verifier
      await expect(licensing.connect(verifier).logVerification(licenseId))
        .to.emit(licensing, "LicenseVerified");
    });

    it("Should reject reinstating an active license and status changes on nonexistent licenses", async function () {
      const { licensing, authority, licenseId } = await issueActiveLicenseFixture();

      await expect(licensing.connect(authority).reinstateLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "InvalidStatusTransition")
        .withArgs(licenseId, LicenseStatus.ACTIVE, LicenseStatus.ACTIVE);

      const unknownId = ethers.keccak256(ethers.toUtf8Bytes("nonexistent-license"));
      await expect(licensing.connect(authority).suspendLicense(unknownId))
        .to.be.revertedWithCustomError(licensing, "LicenseNotFound")
        .withArgs(unknownId);
      await expect(licensing.connect(authority).reinstateLicense(unknownId))
        .to.be.revertedWithCustomError(licensing, "LicenseNotFound")
        .withArgs(unknownId);
      await expect(licensing.connect(authority).revokeLicense(unknownId))
        .to.be.revertedWithCustomError(licensing, "LicenseNotFound")
        .withArgs(unknownId);
    });

    it("Should perform public read-only verification without a transaction or gas cost", async function () {
      const { licensing, outsider, licenseId } = await issueActiveLicenseFixture();

      const balanceBefore = await ethers.provider.getBalance(outsider.address);
      const [isValid, effectiveStatus] = await licensing
        .connect(outsider)
        .verifyLicense.staticCall(licenseId);
      const balanceAfter = await ethers.provider.getBalance(outsider.address);

      expect(isValid).to.equal(true);
      expect(effectiveStatus).to.equal(EffectiveStatus.ACTIVE);
      expect(balanceAfter).to.equal(balanceBefore);
    });

    it("Should reject logVerification for an unknown license ID", async function () {
      const { licensing, verifier } = await deployFixture();
      const unknownId = ethers.keccak256(ethers.toUtf8Bytes("unknown-log-verification"));

      await expect(licensing.connect(verifier).logVerification(unknownId))
        .to.be.revertedWithCustomError(licensing, "LicenseNotFound")
        .withArgs(unknownId);
    });
  });

  describe("Events & State Consistency", function () {
    it("Should emit exact event arguments matching stored state across the lifecycle", async function () {
      const { licensing, school, examiner, authority, verifier, applicantId, licenseId } =
        await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);

      // 1. TrainingCompleted
      const trainTx = await licensing
        .connect(school)
        .recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      const trainReceipt = await trainTx.wait();
      const trainBlock = await ethers.provider.getBlock(trainReceipt!.blockNumber);
      await expect(trainTx)
        .to.emit(licensing, "TrainingCompleted")
        .withArgs(applicantId, CATEGORY_AUTO, 1n, school.address, BigInt(trainBlock!.timestamp));

      const [completed, recordedSchool, completedAt] = await licensing.getTrainingRecord(
        applicantId,
        CATEGORY_AUTO,
      );
      expect(completed).to.equal(true);
      expect(recordedSchool).to.equal(school.address);
      expect(completedAt).to.equal(BigInt(trainBlock!.timestamp));

      // 2. ExamResultRecorded
      const examTx = await licensing
        .connect(examiner)
        .recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      const examReceipt = await examTx.wait();
      const examBlock = await ethers.provider.getBlock(examReceipt!.blockNumber);
      await expect(examTx)
        .to.emit(licensing, "ExamResultRecorded")
        .withArgs(
          applicantId,
          CATEGORY_AUTO,
          1n,
          ExamStatus.PASSED,
          examiner.address,
          BigInt(examBlock!.timestamp),
        );

      const [examStatus, recordedExaminer, recordedAt] = await licensing.getExamRecord(
        applicantId,
        CATEGORY_AUTO,
      );
      expect(examStatus).to.equal(ExamStatus.PASSED);
      expect(recordedExaminer).to.equal(examiner.address);
      expect(recordedAt).to.equal(BigInt(examBlock!.timestamp));

      // 3. LicenseIssued
      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      const issueTx = await licensing
        .connect(authority)
        .issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO);
      const issueReceipt = await issueTx.wait();
      const issueBlock = await ethers.provider.getBlock(issueReceipt!.blockNumber);
      await expect(issueTx)
        .to.emit(licensing, "LicenseIssued")
        .withArgs(
          licenseId,
          applicantId,
          CATEGORY_AUTO,
          1n,
          ethers.ZeroHash,
          authority.address,
          BigInt(issueBlock!.timestamp),
          futureExpiry,
        );

      // 4. LicenseStatusChanged (ACTIVE -> SUSPENDED -> REVOKED)
      const suspendTx = await licensing.connect(authority).suspendLicense(licenseId);
      const suspendReceipt = await suspendTx.wait();
      const suspendBlock = await ethers.provider.getBlock(suspendReceipt!.blockNumber);
      await expect(suspendTx)
        .to.emit(licensing, "LicenseStatusChanged")
        .withArgs(
          licenseId,
          LicenseStatus.ACTIVE,
          LicenseStatus.SUSPENDED,
          authority.address,
          BigInt(suspendBlock!.timestamp),
        );

      // 5. LicenseVerified (optional verifier log)
      const verifyTx = await licensing.connect(verifier).logVerification(licenseId);
      const verifyReceipt = await verifyTx.wait();
      const verifyBlock = await ethers.provider.getBlock(verifyReceipt!.blockNumber);
      await expect(verifyTx)
        .to.emit(licensing, "LicenseVerified")
        .withArgs(
          licenseId,
          verifier.address,
          false,
          EffectiveStatus.SUSPENDED,
          BigInt(verifyBlock!.timestamp),
        );
    });

    it("Should leave zero partial state changes when transactions revert", async function () {
      const { licensing, school, examiner, authority, outsider, applicantId, licenseId } =
        await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);

      // Failed exam before training leaves exam status NOT_TAKEN
      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      ).to.be.revertedWithCustomError(licensing, "TrainingNotCompleted");
      const [examBefore] = await licensing.getExamRecord(applicantId, CATEGORY_AUTO);
      expect(examBefore).to.equal(ExamStatus.NOT_TAKEN);

      // Failed issuance with invalid expiry leaves license NONE
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const pastExpiry = (await latestTimestamp()) - 1n;
      await expect(
        licensing.connect(authority).issueLicense(licenseId, applicantId, pastExpiry, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "InvalidExpirationTimestamp");

      const [isValidAfterFail, statusAfterFail] = await licensing.verifyLicense(licenseId);
      expect(isValidAfterFail).to.equal(false);
      expect(statusAfterFail).to.equal(EffectiveStatus.NONE);

      // Failed unauthorized suspension leaves active license ACTIVE
      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();
      await licensing.connect(authority).issueLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO);
      await expect(licensing.connect(outsider).suspendLicense(licenseId))
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, LICENSING_AUTHORITY_ROLE);

      const [isValidAfterUnauth, statusAfterUnauth] = await licensing.verifyLicense(licenseId);
      expect(isValidAfterUnauth).to.equal(true);
      expect(statusAfterUnauth).to.equal(EffectiveStatus.ACTIVE);
    });
  });

  describe("Milestone 4: Cycles, Renewal, Reapplication, Cancellation & Lineage", function () {
    async function completeInitialCycle(
      ctx: Awaited<ReturnType<typeof deployFixture>>,
      applicantId: string,
      licenseId: string,
      category: number,
      ttlSeconds = 1000,
    ) {
      await ctx.licensing.connect(ctx.authority).startInitialCycle(applicantId, category);
      await ctx.licensing.connect(ctx.school).recordTrainingCompletion(applicantId, category);
      await ctx.licensing
        .connect(ctx.examiner)
        .recordExamResult(applicantId, category, ExamStatus.PASSED);
      const expiry = (await latestTimestamp()) + BigInt(ttlSeconds);
      await ctx.licensing
        .connect(ctx.authority)
        .issueLicense(licenseId, applicantId, expiry, category);
      return expiry;
    }

    it("Should enforce initial cycle authorization and reject actions before cycle starts", async function () {
      const { licensing, school, examiner, authority, outsider, applicantId, licenseId } =
        await deployFixture();
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();

      await expect(licensing.connect(outsider).startInitialCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, LICENSING_AUTHORITY_ROLE);

      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "CycleNotStarted")
        .withArgs(applicantId, CATEGORY_AUTO);

      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      )
        .to.be.revertedWithCustomError(licensing, "CycleNotStarted")
        .withArgs(applicantId, CATEGORY_AUTO);

      const expiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await expect(
        licensing.connect(authority).issueLicense(licenseId, applicantId, expiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "CycleNotStarted")
        .withArgs(applicantId, CATEGORY_AUTO);

      await expect(licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO))
        .to.emit(licensing, "CycleStarted");
    });

    it("Should prevent duplicate initial cycle starts when in progress or already licensed", async function () {
      const ctx = await deployFixture();
      const { licensing, authority, applicantId, licenseId } = ctx;

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await expect(licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "ActiveCycleInProgress")
        .withArgs(applicantId, CATEGORY_AUTO, 1n);

      await ctx.licensing.connect(ctx.school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await ctx.licensing
        .connect(ctx.examiner)
        .recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      const expiry = (await latestTimestamp()) + 1000n;
      await licensing.connect(authority).issueLicense(licenseId, applicantId, expiry, CATEGORY_AUTO);

      await expect(licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "ApplicantAlreadyLicensed")
        .withArgs(applicantId, CATEGORY_AUTO);
    });

    it("Should complete the renewal happy path after expiration while preserving old license", async function () {
      const ctx = await deployFixture();
      const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;

      await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 100);
      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);

      const renewalTx = await licensing
        .connect(authority)
        .startRenewalCycle(applicantId, CATEGORY_AUTO);
      const renewalReceipt = await renewalTx.wait();
      const renewalBlock = await ethers.provider.getBlock(renewalReceipt!.blockNumber);
      await expect(renewalTx)
        .to.emit(licensing, "CycleStarted")
        .withArgs(
          applicantId,
          CATEGORY_AUTO,
          2n,
          CycleType.RENEWAL,
          licenseId,
          authority.address,
          BigInt(renewalBlock!.timestamp),
        );

      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing
        .connect(examiner)
        .recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const renewedId = ethers.keccak256(ethers.toUtf8Bytes("license-renewed-001"));
      const newExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await expect(
        licensing.connect(authority).renewLicense(renewedId, applicantId, newExpiry, CATEGORY_AUTO),
      ).to.emit(licensing, "LicenseIssued");

      const [oldValid, oldStatus] = await licensing.verifyLicense(licenseId);
      const [newValid, newStatus] = await licensing.verifyLicense(renewedId);
      expect(oldValid).to.equal(false);
      expect(oldStatus).to.equal(EffectiveStatus.EXPIRED);
      expect(newValid).to.equal(true);
      expect(newStatus).to.equal(EffectiveStatus.ACTIVE);
      expect(await licensing.getPreviousLicenseId(renewedId)).to.equal(licenseId);
    });

    it("Should reject renewal for nonexistent, active, suspended, and revoked licenses", async function () {
      const ctx = await deployFixture();
      const { licensing, authority, applicantId, licenseId } = ctx;

      // Nonexistent
      await expect(licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "NoPriorLicense")
        .withArgs(applicantId, CATEGORY_AUTO);

      // Active (unexpired)
      await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 500);
      await expect(licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "LicenseNotExpired");

      // Suspended (even after expiresAt)
      await licensing.connect(authority).suspendLicense(licenseId);
      await ethers.provider.send("evm_increaseTime", [600]);
      await ethers.provider.send("evm_mine", []);
      await expect(licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "LicenseSuspendedCannotRenew")
        .withArgs(licenseId);

      // Revoked
      await licensing.connect(authority).revokeLicense(licenseId);
      await expect(licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "LicenseRevokedMustReapply")
        .withArgs(licenseId);
    });

    it("Should complete the reapplication happy path after revocation while keeping old license REVOKED", async function () {
      const ctx = await deployFixture();
      const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;

      await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 1000);
      await licensing.connect(authority).revokeLicense(licenseId);

      const reappTx = await licensing
        .connect(authority)
        .startReapplicationCycle(applicantId, CATEGORY_AUTO);
      const reappReceipt = await reappTx.wait();
      const reappBlock = await ethers.provider.getBlock(reappReceipt!.blockNumber);
      await expect(reappTx)
        .to.emit(licensing, "CycleStarted")
        .withArgs(
          applicantId,
          CATEGORY_AUTO,
          2n,
          CycleType.REAPPLICATION,
          licenseId,
          authority.address,
          BigInt(reappBlock!.timestamp),
        );

      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing
        .connect(examiner)
        .recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      const reappliedId = ethers.keccak256(ethers.toUtf8Bytes("license-reapplied-001"));
      const newExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await expect(
        licensing
          .connect(authority)
          .issueReappliedLicense(reappliedId, applicantId, newExpiry, CATEGORY_AUTO),
      ).to.emit(licensing, "LicenseIssued");

      const [oldValid, oldStatus] = await licensing.verifyLicense(licenseId);
      const [newValid, newStatus] = await licensing.verifyLicense(reappliedId);
      expect(oldValid).to.equal(false);
      expect(oldStatus).to.equal(EffectiveStatus.REVOKED);
      expect(newValid).to.equal(true);
      expect(newStatus).to.equal(EffectiveStatus.ACTIVE);
      expect(await licensing.getPreviousLicenseId(reappliedId)).to.equal(licenseId);
    });

    it("Should reject reapplication for nonexistent, active, suspended, and expired non-revoked licenses", async function () {
      const ctx = await deployFixture();
      const { licensing, authority, applicantId, licenseId } = ctx;

      await expect(licensing.connect(authority).startReapplicationCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "NoPriorLicense")
        .withArgs(applicantId, CATEGORY_AUTO);

      await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 500);
      await expect(licensing.connect(authority).startReapplicationCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "LicenseNotRevokedForReapplication")
        .withArgs(licenseId, LicenseStatus.ACTIVE);

      await licensing.connect(authority).suspendLicense(licenseId);
      await expect(licensing.connect(authority).startReapplicationCycle(applicantId, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "LicenseNotRevokedForReapplication")
        .withArgs(licenseId, LicenseStatus.SUSPENDED);

      const app2 = ethers.keccak256(ethers.toUtf8Bytes("applicant-exp-reapp"));
      const lic2 = ethers.keccak256(ethers.toUtf8Bytes("license-exp-reapp"));
      await completeInitialCycle(ctx, app2, lic2, CATEGORY_AUTO, 100);
      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);
      await expect(licensing.connect(authority).startReapplicationCycle(app2, CATEGORY_AUTO))
        .to.be.revertedWithCustomError(licensing, "LicenseNotRevokedForReapplication")
        .withArgs(lic2, LicenseStatus.ACTIVE);
    });

    it("Should enforce cancellation authorization, active-cycle checks, and reason length boundaries", async function () {
      const { licensing, authority, outsider, applicantId } = await deployFixture();
      const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();

      await expect(
        licensing.connect(outsider).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "reason"),
      )
        .to.be.revertedWithCustomError(licensing, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, LICENSING_AUTHORITY_ROLE);

      await expect(
        licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "No cycle"),
      )
        .to.be.revertedWithCustomError(licensing, "NoActiveCycleToCancel")
        .withArgs(applicantId, CATEGORY_AUTO);

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);

      // Empty reason
      await expect(
        licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, ""),
      ).to.be.revertedWithCustomError(licensing, "EmptyCancellationReason");

      // 257-byte reason
      const reason257 = "a".repeat(257);
      await expect(
        licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, reason257),
      )
        .to.be.revertedWithCustomError(licensing, "CancellationReasonTooLong")
        .withArgs(257n, 256n);

      // Exact 256-byte reason succeeds
      const reason256 = "a".repeat(256);
      await expect(
        licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, reason256),
      ).to.emit(licensing, "CycleCancelled");

      // Cannot cancel twice
      await expect(
        licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "duplicate"),
      )
        .to.be.revertedWithCustomError(licensing, "CycleAlreadyCancelled")
        .withArgs(applicantId, CATEGORY_AUTO, 1n);
    });

    it("Should reject whitespace-only cancellation reasons and accept whitespace around meaningful text", async function () {
      const { licensing, authority, applicantId } = await deployFixture();

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);

      // Spaces only
      await expect(
        licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "   "),
      ).to.be.revertedWithCustomError(licensing, "EmptyCancellationReason");

      // Tabs, newlines, and other ASCII whitespace only
      await expect(
        licensing
          .connect(authority)
          .cancelQualificationCycle(applicantId, CATEGORY_AUTO, "\t\n\r\f\v"),
      ).to.be.revertedWithCustomError(licensing, "EmptyCancellationReason");

      // Meaningful text surrounded by whitespace is accepted
      await expect(
        licensing
          .connect(authority)
          .cancelQualificationCycle(applicantId, CATEGORY_AUTO, "  \t Duplicate entry \n "),
      ).to.emit(licensing, "CycleCancelled");
    });

    it("Should block training, exam, and issuance on a cancelled cycle and allow recovery across all cycle types", async function () {
      const ctx = await deployFixture();
      const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;

      // 1. Initial cycle cancelled -> blocked -> recover with startInitialCycle
      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "Wrong category");

      await expect(
        licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "CycleAlreadyCancelled");
      await expect(
        licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED),
      ).to.be.revertedWithCustomError(licensing, "CycleAlreadyCancelled");

      const expiry1 = (await latestTimestamp()) + 100n;
      await expect(
        licensing.connect(authority).issueLicense(licenseId, applicantId, expiry1, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "CycleAlreadyCancelled");

      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      await licensing.connect(authority).issueLicense(licenseId, applicantId, expiry1, CATEGORY_AUTO);

      // 2. Renewal cycle cancelled -> blocked -> recover with startRenewalCycle
      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);
      await licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "Reset renewal");

      const renewedId = ethers.keccak256(ethers.toUtf8Bytes("lic-renew-rec"));
      const expiry2 = (await latestTimestamp()) + 1000n;
      await expect(
        licensing.connect(authority).renewLicense(renewedId, applicantId, expiry2, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "CycleAlreadyCancelled");

      await licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      await licensing.connect(authority).renewLicense(renewedId, applicantId, expiry2, CATEGORY_AUTO);

      // 3. Reapplication cycle cancelled -> blocked -> recover with startReapplicationCycle
      await licensing.connect(authority).revokeLicense(renewedId);
      await licensing.connect(authority).startReapplicationCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "Reset reapp");

      const reappId = ethers.keccak256(ethers.toUtf8Bytes("lic-reapp-rec"));
      const expiry3 = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await expect(
        licensing.connect(authority).issueReappliedLicense(reappId, applicantId, expiry3, CATEGORY_AUTO),
      ).to.be.revertedWithCustomError(licensing, "CycleAlreadyCancelled");

      await licensing.connect(authority).startReapplicationCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      await licensing.connect(authority).issueReappliedLicense(reappId, applicantId, expiry3, CATEGORY_AUTO);

      expect(await licensing.getLatestLicenseId(applicantId, CATEGORY_AUTO)).to.equal(reappId);
    });

    it("Should handle mid-renewal revocation via cancellation and reapplication, and prevent post-issuance cancellation", async function () {
      const ctx = await deployFixture();
      const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;

      await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 100);

      // Cannot cancel a cycle that already issued a license
      await expect(
        licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "Too late"),
      )
        .to.be.revertedWithCustomError(licensing, "CycleAlreadyIssued")
        .withArgs(applicantId, CATEGORY_AUTO, 1n);

      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);

      await licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

      // Authority revokes the expired license mid-renewal
      await licensing.connect(authority).revokeLicense(licenseId);
      const renewedId = ethers.keccak256(ethers.toUtf8Bytes("lic-blocked-renew"));
      const expiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);

      await expect(
        licensing.connect(authority).renewLicense(renewedId, applicantId, expiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "LicenseRevokedMustReapply")
        .withArgs(licenseId);

      // Cancel stuck renewal cycle and switch to reapplication
      await licensing.connect(authority).cancelQualificationCycle(applicantId, CATEGORY_AUTO, "Revoked mid-renewal");
      await licensing.connect(authority).startReapplicationCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      await licensing.connect(authority).issueReappliedLicense(renewedId, applicantId, expiry, CATEGORY_AUTO);

      const [, status] = await licensing.verifyLicense(renewedId);
      expect(status).to.equal(EffectiveStatus.ACTIVE);
    });

    it("Should enforce cross-workflow cycle-type checks and CycleNotStarted on missing cycles", async function () {
      const ctx = await deployFixture();
      const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;
      const futureExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);

      // Missing cycle on renewLicense and issueReappliedLicense
      await expect(
        licensing.connect(authority).renewLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "CycleNotStarted")
        .withArgs(applicantId, CATEGORY_AUTO);

      await expect(
        licensing.connect(authority).issueReappliedLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "CycleNotStarted")
        .withArgs(applicantId, CATEGORY_AUTO);

      // INITIAL cycle rejects renewLicense and issueReappliedLicense
      await licensing.connect(authority).startInitialCycle(applicantId, CATEGORY_AUTO);
      await expect(
        licensing.connect(authority).renewLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "InvalidCycleType")
        .withArgs(applicantId, CATEGORY_AUTO, 1n, CycleType.RENEWAL, CycleType.INITIAL);

      await expect(
        licensing.connect(authority).issueReappliedLicense(licenseId, applicantId, futureExpiry, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "InvalidCycleType")
        .withArgs(applicantId, CATEGORY_AUTO, 1n, CycleType.REAPPLICATION, CycleType.INITIAL);

      // Complete initial, expire, start RENEWAL -> rejects issueLicense and issueReappliedLicense
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      const exp1 = (await latestTimestamp()) + 100n;
      await licensing.connect(authority).issueLicense(licenseId, applicantId, exp1, CATEGORY_AUTO);
      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);

      await licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO);
      const lic2 = ethers.keccak256(ethers.toUtf8Bytes("lic-cross-2"));
      const exp2 = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);

      await expect(
        licensing.connect(authority).issueLicense(lic2, applicantId, exp2, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "InvalidCycleType")
        .withArgs(applicantId, CATEGORY_AUTO, 2n, CycleType.INITIAL, CycleType.RENEWAL);

      await expect(
        licensing.connect(authority).issueReappliedLicense(lic2, applicantId, exp2, CATEGORY_AUTO),
      )
        .to.be.revertedWithCustomError(licensing, "InvalidCycleType")
        .withArgs(applicantId, CATEGORY_AUTO, 2n, CycleType.REAPPLICATION, CycleType.RENEWAL);
    });

    it("Should return accurate historical getters, lineage, and reject invalid historical cycle queries", async function () {
      const ctx = await deployFixture();
      const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;

      const [c0, t0, issued0, cancelled0] = await licensing.getCurrentCycleInfo(
        applicantId,
        CATEGORY_AUTO,
      );
      expect(c0).to.equal(0n);
      expect(t0).to.equal(CycleType.NONE);
      expect(issued0).to.equal(false);
      expect(cancelled0).to.equal(false);

      await expect(licensing.getTrainingRecordByCycle(applicantId, CATEGORY_AUTO, 0))
        .to.be.revertedWithCustomError(licensing, "InvalidCycle")
        .withArgs(0n);
      await expect(licensing.getExamRecordByCycle(applicantId, CATEGORY_AUTO, 1))
        .to.be.revertedWithCustomError(licensing, "InvalidCycle")
        .withArgs(1n);

      // Cycle 1: Initial
      await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 100);
      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);

      // Cycle 2: Renewal
      await licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO);
      await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
      await licensing.connect(examiner).recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);
      const lic2 = ethers.keccak256(ethers.toUtf8Bytes("lic-hist-2"));
      const exp2 = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
      await licensing.connect(authority).renewLicense(lic2, applicantId, exp2, CATEGORY_AUTO);

      const history = await licensing.getLicenseHistory(applicantId, CATEGORY_AUTO);
      expect(history).to.deep.equal([licenseId, lic2]);
      expect(await licensing.getLatestLicenseId(applicantId, CATEGORY_AUTO)).to.equal(lic2);
      expect(await licensing.getPreviousLicenseId(licenseId)).to.equal(ethers.ZeroHash);
      expect(await licensing.getPreviousLicenseId(lic2)).to.equal(licenseId);

      const [c2, t2, issued2, cancelled2] = await licensing.getCurrentCycleInfo(
        applicantId,
        CATEGORY_AUTO,
      );
      expect(c2).to.equal(2n);
      expect(t2).to.equal(CycleType.RENEWAL);
      expect(issued2).to.equal(true);
      expect(cancelled2).to.equal(false);

      const [trained1] = await licensing.getTrainingRecordByCycle(applicantId, CATEGORY_AUTO, 1);
      const [exam1] = await licensing.getExamRecordByCycle(applicantId, CATEGORY_AUTO, 1);
      const [trained2] = await licensing.getTrainingRecordByCycle(applicantId, CATEGORY_AUTO, 2);
      const [exam2] = await licensing.getExamRecordByCycle(applicantId, CATEGORY_AUTO, 2);
      expect(trained1).to.equal(true);
      expect(exam1).to.equal(ExamStatus.PASSED);
      expect(trained2).to.equal(true);
      expect(exam2).to.equal(ExamStatus.PASSED);

      await expect(licensing.getTrainingRecordByCycle(applicantId, CATEGORY_AUTO, 3))
        .to.be.revertedWithCustomError(licensing, "InvalidCycle")
        .withArgs(3n);
    });

    describe("Cycle-Start Input Validation", function () {
      it("Should reject zero applicant ID in startInitialCycle", async function () {
        const { licensing, authority } = await deployFixture();

        await expect(
          licensing.connect(authority).startInitialCycle(ethers.ZeroHash, CATEGORY_AUTO),
        ).to.be.revertedWithCustomError(licensing, "InvalidApplicantId");
      });

      it("Should reject category 0 in startInitialCycle", async function () {
        const { licensing, authority, applicantId } = await deployFixture();

        await expect(
          licensing.connect(authority).startInitialCycle(applicantId, 0),
        )
          .to.be.revertedWithCustomError(licensing, "InvalidCategory")
          .withArgs(0);
      });

      it("Should reject category 7 in startInitialCycle", async function () {
        const { licensing, authority, applicantId } = await deployFixture();

        await expect(
          licensing.connect(authority).startInitialCycle(applicantId, 7),
        )
          .to.be.revertedWithCustomError(licensing, "InvalidCategory")
          .withArgs(7);
      });

      it("Should reject zero applicant ID in startRenewalCycle", async function () {
        const { licensing, authority } = await deployFixture();

        await expect(
          licensing.connect(authority).startRenewalCycle(ethers.ZeroHash, CATEGORY_AUTO),
        ).to.be.revertedWithCustomError(licensing, "InvalidApplicantId");
      });

      it("Should reject category 0 in startRenewalCycle", async function () {
        const { licensing, authority, applicantId } = await deployFixture();

        await expect(
          licensing.connect(authority).startRenewalCycle(applicantId, 0),
        )
          .to.be.revertedWithCustomError(licensing, "InvalidCategory")
          .withArgs(0);
      });

      it("Should reject category 7 in startRenewalCycle", async function () {
        const { licensing, authority, applicantId } = await deployFixture();

        await expect(
          licensing.connect(authority).startRenewalCycle(applicantId, 7),
        )
          .to.be.revertedWithCustomError(licensing, "InvalidCategory")
          .withArgs(7);
      });

      it("Should reject zero applicant ID in startReapplicationCycle", async function () {
        const { licensing, authority } = await deployFixture();

        await expect(
          licensing.connect(authority).startReapplicationCycle(ethers.ZeroHash, CATEGORY_AUTO),
        ).to.be.revertedWithCustomError(licensing, "InvalidApplicantId");
      });

      it("Should reject category 0 in startReapplicationCycle", async function () {
        const { licensing, authority, applicantId } = await deployFixture();

        await expect(
          licensing.connect(authority).startReapplicationCycle(applicantId, 0),
        )
          .to.be.revertedWithCustomError(licensing, "InvalidCategory")
          .withArgs(0);
      });

      it("Should reject category 7 in startReapplicationCycle", async function () {
        const { licensing, authority, applicantId } = await deployFixture();

        await expect(
          licensing.connect(authority).startReapplicationCycle(applicantId, 7),
        )
          .to.be.revertedWithCustomError(licensing, "InvalidCategory")
          .withArgs(7);
      });
    });

    describe("Duplicate License ID Protection", function () {
      it("Should reject duplicate licenseId in renewLicense and preserve original record", async function () {
        const ctx = await deployFixture();
        const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;

        const origExpiry = await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 100);
        await ethers.provider.send("evm_increaseTime", [100]);
        await ethers.provider.send("evm_mine", []);

        await licensing.connect(authority).startRenewalCycle(applicantId, CATEGORY_AUTO);
        await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
        await licensing
          .connect(examiner)
          .recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

        const newExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
        await expect(
          licensing.connect(authority).renewLicense(licenseId, applicantId, newExpiry, CATEGORY_AUTO),
        )
          .to.be.revertedWithCustomError(licensing, "LicenseAlreadyExists")
          .withArgs(licenseId);

        const [isValid, status, , expiresAt, issuer, category] =
          await licensing.verifyLicense(licenseId);
        expect(isValid).to.equal(false);
        expect(status).to.equal(EffectiveStatus.EXPIRED);
        expect(expiresAt).to.equal(origExpiry);
        expect(issuer).to.equal(authority.address);
        expect(category).to.equal(CATEGORY_AUTO);

        expect(await licensing.getLicenseHistory(applicantId, CATEGORY_AUTO)).to.deep.equal([
          licenseId,
        ]);
        expect(await licensing.getLatestLicenseId(applicantId, CATEGORY_AUTO)).to.equal(licenseId);
        const [, , hasIssuedLicense] = await licensing.getCurrentCycleInfo(
          applicantId,
          CATEGORY_AUTO,
        );
        expect(hasIssuedLicense).to.equal(false);
      });

      it("Should reject duplicate licenseId in issueReappliedLicense and preserve revoked record", async function () {
        const ctx = await deployFixture();
        const { licensing, school, examiner, authority, applicantId, licenseId } = ctx;

        const origExpiry = await completeInitialCycle(ctx, applicantId, licenseId, CATEGORY_AUTO, 1000);
        await licensing.connect(authority).revokeLicense(licenseId);

        await licensing.connect(authority).startReapplicationCycle(applicantId, CATEGORY_AUTO);
        await licensing.connect(school).recordTrainingCompletion(applicantId, CATEGORY_AUTO);
        await licensing
          .connect(examiner)
          .recordExamResult(applicantId, CATEGORY_AUTO, ExamStatus.PASSED);

        const newExpiry = (await latestTimestamp()) + BigInt(ONE_YEAR_SECONDS);
        await expect(
          licensing
            .connect(authority)
            .issueReappliedLicense(licenseId, applicantId, newExpiry, CATEGORY_AUTO),
        )
          .to.be.revertedWithCustomError(licensing, "LicenseAlreadyExists")
          .withArgs(licenseId);

        const [isValid, status, , expiresAt, issuer, category] =
          await licensing.verifyLicense(licenseId);
        expect(isValid).to.equal(false);
        expect(status).to.equal(EffectiveStatus.REVOKED);
        expect(expiresAt).to.equal(origExpiry);
        expect(issuer).to.equal(authority.address);
        expect(category).to.equal(CATEGORY_AUTO);

        expect(await licensing.getLicenseHistory(applicantId, CATEGORY_AUTO)).to.deep.equal([
          licenseId,
        ]);
        expect(await licensing.getLatestLicenseId(applicantId, CATEGORY_AUTO)).to.equal(licenseId);
        const [, , hasIssuedLicense] = await licensing.getCurrentCycleInfo(
          applicantId,
          CATEGORY_AUTO,
        );
        expect(hasIssuedLicense).to.equal(false);
      });
    });
  });
});
