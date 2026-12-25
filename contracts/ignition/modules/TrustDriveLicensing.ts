import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("TrustDriveLicensingModule", (m) => {
  const admin = m.getAccount(0);

  const trustDriveLicensing = m.contract("TrustDriveLicensing", [], {
    from: admin,
  });

  const licensingAuthorityAccount = m.getParameter(
    "licensingAuthorityAccount",
    m.getAccount(1),
  );
  const drivingSchoolAccount = m.getParameter(
    "drivingSchoolAccount",
    m.getAccount(2),
  );
  const examinerAccount = m.getParameter("examinerAccount", m.getAccount(3));
  const verifierAccount = m.getParameter("verifierAccount", m.getAccount(4));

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
