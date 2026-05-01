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

test("Sprint 2 Performance & Load Test - Receipt PDF Generation", async (t) => {
  const mockPayment = {
    id: 1,
    session_id: 99,
    payment_code: "TEST_PERF_123",
    amount: 50000,
    status: "paid",
    paid_at: new Date(),
    session: {
      id: 99,
      license_plate: "99A-PERF",
      vehicle_type: "car",
      time_in: new Date(Date.now() - 2 * 60 * 60 * 1000),
      time_out: new Date(),
    }
  };

  await t.test("Simulate 50 concurrent PDF generations", async () => {
    const restoreFindOne = patchMethod(Payment, "findOne", async () => mockPayment);

    try {
      const startTime = Date.now();
      const numRequests = 50;
      const requests = [];

      for (let i = 0; i < numRequests; i++) {
        requests.push(request(app).get("/api/payment/1/receipt"));
      }

      const responses = await Promise.all(requests);
      const durationMs = Date.now() - startTime;

      console.log(`[Performance] 50 concurrent PDF generations took ${durationMs}ms`);

      for (const res of responses) {
        assert.equal(res.status, 200);
        assert.equal(res.headers["content-type"], "application/pdf");
      }

      // Đảm bảo thời gian tạo 50 file PDF đồng thời không vượt quá 3 giây (3000ms)
      assert.ok(durationMs < 3000, `Performance degraded! Took ${durationMs}ms`);
    } finally {
      restoreFindOne();
    }
  });
});
