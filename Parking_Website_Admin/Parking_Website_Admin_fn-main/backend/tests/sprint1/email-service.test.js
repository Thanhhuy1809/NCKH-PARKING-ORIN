const test = require("node:test");
const assert = require("node:assert/strict");

const emailServicePath = require.resolve("../../src/services/emailService");

const loadFreshEmailService = () => {
  delete require.cache[emailServicePath];
  return require("../../src/services/emailService");
};

const backupEnv = (keys) => {
  const snapshot = {};
  for (const key of keys) {
    snapshot[key] = process.env[key];
  }
  return snapshot;
};

const restoreEnv = (snapshot) => {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value == null) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
};

test("Sprint 1 email service behavior", async (t) => {
  const envKeys = [
    "NODE_ENV",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASS",
    "SMTP_FROM",
  ];

  await t.test("returns failure in production when SMTP is not configured", async () => {
    const snapshot = backupEnv(envKeys);

    try {
      process.env.NODE_ENV = "production";
      delete process.env.SMTP_HOST;
      delete process.env.SMTP_PORT;
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      delete process.env.SMTP_FROM;

      const emailService = loadFreshEmailService();
      const result = await emailService.sendOTPEmail(
        "prod.user@example.com",
        "123456",
        "register",
      );

      assert.equal(emailService.IS_CONFIGURED, false);
      assert.equal(result.success, false);
      assert.equal(result.error, "SMTP_NOT_CONFIGURED");
    } finally {
      restoreEnv(snapshot);
      delete require.cache[emailServicePath];
    }
  });

  await t.test("returns dev success when SMTP is not configured outside production", async () => {
    const snapshot = backupEnv(envKeys);

    try {
      process.env.NODE_ENV = "development";
      delete process.env.SMTP_HOST;
      delete process.env.SMTP_PORT;
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      delete process.env.SMTP_FROM;

      const emailService = loadFreshEmailService();
      const result = await emailService.sendOTPEmail(
        "dev.user@example.com",
        "654321",
        "register",
      );

      assert.equal(emailService.IS_CONFIGURED, false);
      assert.equal(result.success, true);
      assert.match(result.messageId, /^dev-/);
    } finally {
      restoreEnv(snapshot);
      delete require.cache[emailServicePath];
    }
  });
});
