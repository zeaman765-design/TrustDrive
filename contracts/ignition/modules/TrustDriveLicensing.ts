import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("TrustDriveLicensingModule", (m) => {
  const admin = m.getAccount(0);

  const trustDriveLicensing = m.contract("TrustDriveLicensing", [], {
    from: admin,
  });

  const licensingAuthorityAccount = m.getParameter("licensingAuthorityAccount");
  const drivingSchoolAccount = m.getParameter("drivingSchoolAccount");
  const examinerAccount = m.getParameter("examinerAccount");
  const verifierAccount = m.getParameter("verifierAccount");

  const licensingAuthorityRole = m.staticCall(
    trustDriveLicensing,
    "LICENSING_AUTHORITY_ROLE",
  );
  const drivingSchoolRole = m.staticCall(
    trustDriveLicensing,
    "DRIVING_SCHOOL_ROLE",
  );
  const examinerRole = m.staticCall(trustDriveLicensing, "EXAMINER_ROLE");
  const verifierRole = m.staticCall(trustDriveLicensing, "VERIFIER_ROLE");

  m.call(
    trustDriveLicensing,
    "grantRole",
    [licensingAuthorityRole, licensingAuthorityAccount],
    {
      id: "grantLicensingAuthorityRole",
      from: admin,
    },
  );
  m.call(
    trustDriveLicensing,
    "grantRole",
    [drivingSchoolRole, drivingSchoolAccount],
    {
      id: "grantDrivingSchoolRole",
      from: admin,
    },
  );
  m.call(trustDriveLicensing, "grantRole", [examinerRole, examinerAccount], {
    id: "grantExaminerRole",
    from: admin,
  });
  m.call(trustDriveLicensing, "grantRole", [verifierRole, verifierAccount], {
    id: "grantVerifierRole",
    from: admin,
  });

  return { trustDriveLicensing };
});
