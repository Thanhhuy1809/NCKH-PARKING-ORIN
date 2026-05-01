const test = require("node:test");
const assert = require("node:assert/strict");

// Ensure auth config does not terminate process during isolated tests.
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";

const OtpController = require("../../src/controllers/otpController");
const AuthController = require("../../src/controllers/authController");
const OtpCode = require("../../src/models/OtpCode.model");
const User = require("../../src/models/User.model");
const UserVehicle = require("../../src/models/UserVehicle.model");

const createReq = (body = {}) => ({ body });

const createRes = () => {
  let statusCode = 200;
  let body = null;

  return {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
  };
};

const patchMethod = (target, methodName, implementation) => {
  const original = target[methodName];
  target[methodName] = implementation;
  return () => {
    target[methodName] = original;
  };
};

const noErrorNext = (err) => {
  if (err) throw err;
};

test("Sprint 1 backend OTP/register flow", async (t) => {
  await t.test("sendOtp rejects invalid purpose", async () => {
    const req = createReq({
      phone: "0901234567",
      email: "user@example.com",
      purpose: "invalid",
    });
    const res = createRes();

    await OtpController.sendOtp(req, res, noErrorNext);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.message, "Mục đích không hợp lệ");
  });

  await t.test("sendOtp rejects invalid email", async () => {
    const req = createReq({
      phone: "0901234567",
      email: "invalid-email",
      purpose: "register",
    });
    const res = createRes();

    await OtpController.sendOtp(req, res, noErrorNext);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, "Vui lòng nhập email hợp lệ");
  });

  await t.test("sendOtp blocks duplicated phone on register", async () => {
    const restoreFindByPhone = patchMethod(User, "findByPhone", async () => ({ id: 1 }));

    try {
      const req = createReq({
        phone: "0901234567",
        email: "user@example.com",
        purpose: "register",
      });
      const res = createRes();

      await OtpController.sendOtp(req, res, noErrorNext);

      assert.equal(res.statusCode, 409);
      assert.equal(res.body.message, "Số điện thoại đã được đăng ký");
    } finally {
      restoreFindByPhone();
    }
  });

  await t.test("sendOtp blocks duplicated email on register", async () => {
    const restoreFindByPhone = patchMethod(User, "findByPhone", async () => null);
    const restoreFindOne = patchMethod(User, "findOne", async () => ({ id: 99 }));

    try {
      const req = createReq({
        phone: "0901234567",
        email: "dupe@example.com",
        purpose: "register",
      });
      const res = createRes();

      await OtpController.sendOtp(req, res, noErrorNext);

      assert.equal(res.statusCode, 409);
      assert.equal(res.body.message, "Email đã được sử dụng bởi tài khoản khác");
    } finally {
      restoreFindOne();
      restoreFindByPhone();
    }
  });

  await t.test("sendOtp enforces OTP rate limit", async () => {
    const restoreFindByPhone = patchMethod(User, "findByPhone", async () => null);
    const restoreFindOne = patchMethod(User, "findOne", async () => null);
    const restoreRateLimit = patchMethod(OtpCode, "isRateLimited", async () => true);

    try {
      const req = createReq({
        phone: "0901234567",
        email: "user@example.com",
        purpose: "register",
      });
      const res = createRes();

      await OtpController.sendOtp(req, res, noErrorNext);

      assert.equal(res.statusCode, 429);
      assert.match(res.body.message, /quá nhiều mã OTP/i);
    } finally {
      restoreRateLimit();
      restoreFindOne();
      restoreFindByPhone();
    }
  });

  await t.test("sendOtp succeeds and returns OTP metadata", async () => {
    const oldNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "development";

    const restoreFindByPhone = patchMethod(User, "findByPhone", async () => null);
    const restoreFindOne = patchMethod(User, "findOne", async () => null);
    const restoreRateLimit = patchMethod(OtpCode, "isRateLimited", async () => false);
    const restoreCreateOtp = patchMethod(OtpCode, "createOtp", async () => ({
      code: "123456",
      expiresAt: new Date(Date.now() + 120000),
    }));

    try {
      const req = createReq({
        phone: "0901234567",
        email: "new.user@example.com",
        purpose: "register",
      });
      const res = createRes();

      await OtpController.sendOtp(req, res, noErrorNext);

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.purpose, "register");
      assert.equal(res.body.data.target_type, "email");
      assert.match(res.body.data.target_masked, /^ne\*+/);
      assert.ok(res.body.data.expires_in >= 110);
      assert.ok(res.body.data.expires_in <= 120);
    } finally {
      process.env.NODE_ENV = oldNodeEnv;
      restoreCreateOtp();
      restoreRateLimit();
      restoreFindOne();
      restoreFindByPhone();
    }
  });

  await t.test("verifyOtp rejects invalid email format", async () => {
    const req = createReq({ email: "not-email", code: "123456" });
    const res = createRes();

    await OtpController.verifyOtp(req, res, noErrorNext);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, "Vui lòng cung cấp email hợp lệ");
  });

  await t.test("verifyOtp rejects invalid OTP format", async () => {
    const req = createReq({ email: "user@example.com", code: "12A45" });
    const res = createRes();

    await OtpController.verifyOtp(req, res, noErrorNext);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, "Mã OTP phải là 6 chữ số");
  });

  await t.test("verifyOtp returns wrong-code message with remaining attempts", async () => {
    const restoreVerifyOtp = patchMethod(OtpCode, "verifyOtp", async () => ({
      success: false,
      reason: "WRONG_CODE",
      remaining: 2,
    }));

    try {
      const req = createReq({
        email: "user@example.com",
        code: "123456",
        purpose: "register",
      });
      const res = createRes();

      await OtpController.verifyOtp(req, res, noErrorNext);

      assert.equal(res.statusCode, 400);
      assert.equal(res.body.message, "Mã OTP không đúng. Còn 2 lần thử.");
    } finally {
      restoreVerifyOtp();
    }
  });

  await t.test("verifyOtp succeeds when OTP is valid", async () => {
    const restoreVerifyOtp = patchMethod(OtpCode, "verifyOtp", async () => ({
      success: true,
      otpId: 1,
    }));

    try {
      const req = createReq({
        email: "user@example.com",
        code: "123456",
        purpose: "register",
      });
      const res = createRes();

      await OtpController.verifyOtp(req, res, noErrorNext);

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.verified, true);
      assert.equal(res.body.data.purpose, "register");
    } finally {
      restoreVerifyOtp();
    }
  });

  await t.test("register requires verified OTP", async () => {
    const restoreHasVerified = patchMethod(OtpCode, "hasVerified", async () => false);

    try {
      const req = createReq({
        phone: "0901234567",
        full_name: "Nguyen Van A",
        email: "user@example.com",
        password: "Password@123",
      });
      const res = createRes();

      await AuthController.register(req, res, noErrorNext);

      assert.equal(res.statusCode, 400);
      assert.equal(res.body.message, "Vui lòng xác minh OTP qua email trước khi đăng ký");
    } finally {
      restoreHasVerified();
    }
  });

  await t.test("register blocks duplicated phone", async () => {
    const restoreHasVerified = patchMethod(OtpCode, "hasVerified", async () => true);
    const restoreFindByPhone = patchMethod(User, "findByPhone", async () => ({ id: 1 }));

    try {
      const req = createReq({
        phone: "0901234567",
        full_name: "Nguyen Van A",
        email: "user@example.com",
        password: "Password@123",
      });
      const res = createRes();

      await AuthController.register(req, res, noErrorNext);

      assert.equal(res.statusCode, 409);
      assert.equal(res.body.message, "Số điện thoại đã được đăng ký");
    } finally {
      restoreFindByPhone();
      restoreHasVerified();
    }
  });

  await t.test("register succeeds with normalized/deduplicated license plates", async () => {
    const createdVehicles = [];

    const restoreHasVerified = patchMethod(OtpCode, "hasVerified", async () => true);
    const restoreFindByPhone = patchMethod(User, "findByPhone", async () => null);
    const restoreCreateUser = patchMethod(User, "create", async (payload) => ({
      id: 42,
      phone: payload.phone,
      full_name: payload.full_name,
      email: payload.email,
      created_at: new Date("2026-04-25T00:00:00Z"),
    }));
    const restoreCreateVehicle = patchMethod(UserVehicle, "create", async (payload) => {
      const mockVehicle = {
        id: createdVehicles.length + 1,
        user_id: payload.user_id,
        license_plate: payload.license_plate,
        vehicle_type: payload.vehicle_type,
        is_default: payload.is_default,
        created_at: payload.created_at,
      };
      createdVehicles.push(mockVehicle);
      return mockVehicle;
    });

    try {
      const req = createReq({
        username: "0901234567",
        password: "Password@123",
        full_name: "Nguyen Van A",
        email: "User@Example.com",
        license_plates: ["30A12345", "30A-12345", "59H67890"],
      });
      const res = createRes();

      await AuthController.register(req, res, noErrorNext);

      assert.equal(res.statusCode, 201);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.user.phone, "84901234567");
      assert.equal(res.body.data.user.email, "user@example.com");
      assert.equal(res.body.data.vehicles.length, 2);
      assert.deepEqual(
        res.body.data.vehicles.map((v) => v.licensePlate),
        ["30A-12345", "59H-67890"],
      );
      assert.equal(res.body.data.vehicles[0].isDefault, true);
      assert.equal(res.body.data.vehicles[1].isDefault, false);
    } finally {
      restoreCreateVehicle();
      restoreCreateUser();
      restoreFindByPhone();
      restoreHasVerified();
    }
  });

  await t.test("OtpCode.verifyOtp updates attempts and returns remaining tries", async () => {
    const otpRecord = {
      id: 5,
      attempts: 1,
      max_attempts: 5,
      code: "999999",
      updatePayload: null,
      async update(payload) {
        this.updatePayload = payload;
      },
    };

    const restoreFindOne = patchMethod(OtpCode, "findOne", async () => otpRecord);

    try {
      const result = await OtpCode.verifyOtp("user@example.com", "111111", "register");

      assert.equal(result.success, false);
      assert.equal(result.reason, "WRONG_CODE");
      assert.equal(result.remaining, 3);
      assert.deepEqual(otpRecord.updatePayload, { attempts: 2 });
    } finally {
      restoreFindOne();
    }
  });

  await t.test("OtpCode.verifyOtp returns MAX_ATTEMPTS on final wrong attempt", async () => {
    const otpRecord = {
      id: 7,
      attempts: 4,
      max_attempts: 5,
      code: "999999",
      async update() {},
    };

    const restoreFindOne = patchMethod(OtpCode, "findOne", async () => otpRecord);

    try {
      const result = await OtpCode.verifyOtp("user@example.com", "123456", "register");

      assert.equal(result.success, false);
      assert.equal(result.reason, "MAX_ATTEMPTS");
    } finally {
      restoreFindOne();
    }
  });

  await t.test("OtpCode.verifyOtp marks OTP as verified when code matches", async () => {
    const otpRecord = {
      id: 11,
      attempts: 0,
      max_attempts: 5,
      code: "123456",
      updatePayload: null,
      async update(payload) {
        this.updatePayload = payload;
      },
    };

    const restoreFindOne = patchMethod(OtpCode, "findOne", async () => otpRecord);

    try {
      const result = await OtpCode.verifyOtp("user@example.com", "123456", "register");

      assert.equal(result.success, true);
      assert.equal(result.otpId, 11);
      assert.deepEqual(otpRecord.updatePayload, { verified: true });
    } finally {
      restoreFindOne();
    }
  });

  await t.test("OtpCode.createOtp invalidates active OTP and creates new record", async () => {
    const calls = {
      update: null,
      create: null,
    };

    const restoreGenerate = patchMethod(OtpCode, "generateCode", () => "123456");
    const restoreUpdate = patchMethod(OtpCode, "update", async (...args) => {
      calls.update = args;
      return [1];
    });
    const restoreCreate = patchMethod(OtpCode, "create", async (payload) => {
      calls.create = payload;
      return { id: 88, ...payload };
    });

    try {
      const result = await OtpCode.createOtp("new@example.com", "email", "register");

      assert.equal(result.code, "123456");
      assert.equal(result.otp.target, "new@example.com");
      assert.equal(result.otp.target_type, "email");
      assert.equal(result.otp.purpose, "register");
      assert.equal(result.otp.max_attempts, 5);
      assert.ok(result.expiresAt instanceof Date);
      assert.ok(Array.isArray(calls.update));
      assert.equal(calls.create.target, "new@example.com");
      assert.equal(calls.create.code, "123456");
    } finally {
      restoreCreate();
      restoreUpdate();
      restoreGenerate();
    }
  });

  await t.test("OtpCode.cleanup deletes OTP older than 24 hours", async () => {
    let destroyArgs = null;
    const restoreDestroy = patchMethod(OtpCode, "destroy", async (args) => {
      destroyArgs = args;
      return 7;
    });

    try {
      const deleted = await OtpCode.cleanup();

      assert.equal(deleted, 7);
      assert.ok(destroyArgs);
      assert.ok(destroyArgs.where);
      assert.ok(destroyArgs.where.expires_at);
    } finally {
      restoreDestroy();
    }
  });
});
