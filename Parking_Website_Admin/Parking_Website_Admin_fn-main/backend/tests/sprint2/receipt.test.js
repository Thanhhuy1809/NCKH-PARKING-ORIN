process.env.JWT_SECRET = "testsecret";
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const app = require("../../src/app");
const Payment = require("../../src/models/Payment");

const patchMethod = (target, methodName, implementation) => {
  const original = target[methodName];
  target[methodName] = implementation;
  return () => {
    target[methodName] = original;
  };
};

test("Sprint 2 Receipt Download API", async (t) => {
  const mockPayment = {
    id: 1,
    session_id: 99,
    payment_code: "TEST_RECEIPT_123",
    amount: 50000,
    status: "paid",
    paid_at: new Date(),
    session: {
      id: 99,
      license_plate: "99A-RECEIPT",
      vehicle_type: "car",
      time_in: new Date(Date.now() - 2 * 60 * 60 * 1000),
      time_out: new Date(),
    }
  };

  await t.test("should return 404 for unknown payment ID", async () => {
    const restoreFindOne = patchMethod(Payment, "findOne", async () => null);

    try {
      const res = await request(app).get("/api/payment/999999/receipt");
      assert.equal(res.status, 404);
      assert.equal(res.body.success, false);
      assert.equal(res.body.message, "Không tìm thấy giao dịch hoặc phiên gửi xe");
    } finally {
      restoreFindOne();
    }
  });

  await t.test("should download PDF using payment ID", async () => {
    const restoreFindOne = patchMethod(Payment, "findOne", async () => mockPayment);

    try {
      const res = await request(app).get(`/api/payment/1/receipt`);
      
      assert.equal(res.status, 200);
      assert.equal(res.headers["content-type"], "application/pdf");
      assert.match(
        res.headers["content-disposition"],
        /attachment; filename=receipt_TEST_RECEIPT_123\.pdf/
      );
      assert.ok(res.body instanceof Buffer);
      assert.ok(res.body.toString("ascii", 0, 4) === "%PDF");
    } finally {
      restoreFindOne();
    }
  });

  await t.test("should download PDF using session ID", async () => {
    const restoreFindOne = patchMethod(Payment, "findOne", async () => mockPayment);

    try {
      const res = await request(app).get(`/api/payment/99/receipt`);
      
      assert.equal(res.status, 200);
      assert.equal(res.headers["content-type"], "application/pdf");
      assert.match(
        res.headers["content-disposition"],
        /attachment; filename=receipt_TEST_RECEIPT_123\.pdf/
      );
      assert.ok(res.body instanceof Buffer);
      assert.ok(res.body.toString("ascii", 0, 4) === "%PDF");
    } finally {
      restoreFindOne();
    }
  });
});

