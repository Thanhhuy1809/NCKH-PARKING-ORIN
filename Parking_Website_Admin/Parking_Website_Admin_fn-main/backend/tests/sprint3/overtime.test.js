process.env.JWT_SECRET = "testsecret";
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const app = require("../../src/app");
const ParkingReservation = require("../../src/models/ParkingReservation.model");
const { calculatePenalty } = require("../../src/utils/penaltyCalculator");
const { sequelize } = require("../../src/config/database");

const patchMethod = (target, methodName, implementation) => {
  const original = target[methodName];
  target[methodName] = implementation;
  return () => {
    target[methodName] = original;
  };
};

const jwt = require("jsonwebtoken");
const validToken = jwt.sign({ userId: 1, role: "user" }, process.env.JWT_SECRET);

test("Sprint 3 - Overtime Penalty & Extend Logic", async (t) => {
  await t.test("Penalty Calculator: 15 mins grace period", () => {
    const expected = new Date("2026-04-25T10:00:00Z");
    const now = new Date("2026-04-25T10:10:00Z"); // Quá 10 phút
    const penalty = calculatePenalty(expected, now, "car");
    assert.equal(penalty, 0); // Grace period
  });

  await t.test("Penalty Calculator: Car overtime > 15 mins", () => {
    const expected = new Date("2026-04-25T10:00:00Z");
    const now = new Date("2026-04-25T10:20:00Z"); // Quá 20 phút (<= 30)
    const penalty = calculatePenalty(expected, now, "car");
    assert.equal(penalty, 30000); // Base fee cho Car
  });

  await t.test("Penalty Calculator: Motorcycle overtime > 30 mins", () => {
    const expected = new Date("2026-04-25T10:00:00Z");
    const now = new Date("2026-04-25T10:45:00Z"); // Quá 45 phút (1 block ngoài 30p)
    const penalty = calculatePenalty(expected, now, "motorcycle");
    assert.equal(penalty, 15000); // Base 10000 + 5000 (1 block)
  });

  await t.test("Extend Reservation API requires positive extra hours", async () => {
    const res = await request(app)
      .post("/api/parking/reservations/1/extend")
      .send({ extra_hours: -1 })
      .set("Authorization", `Bearer ${validToken}`);
      
    assert.equal(res.status, 400);
    assert.equal(res.body.message, "Thời gian gia hạn phải lớn hơn 0");
  });

  await t.test("Extend Reservation API success", async () => {
    let saveCalled = false;
    const mockRes = {
      id: 1,
      status: "active",
      duration_hours: 2,
      is_overtime: true,
      penalty_fee: 30000,
      estimated_fee: 50000,
      save: async function () { saveCalled = true; }
    };

    const restoreFindPk = patchMethod(ParkingReservation, "findByPk", async () => mockRes);

    try {
      const res = await request(app)
        .post("/api/parking/reservations/1/extend")
        .send({ extra_hours: 2 })
        .set("Authorization", `Bearer ${validToken}`);
        
      assert.equal(res.status, 200);
      assert.equal(res.body.data.message, "Gia hạn thành công");
      // 30000 penalty + (2 * 10000 hourly)
      assert.equal(res.body.data.extra_fee, 50000); 
      assert.equal(mockRes.duration_hours, 4);
      assert.equal(mockRes.is_overtime, false);
      assert.equal(mockRes.penalty_fee, 0);
      assert.equal(mockRes.estimated_fee, 100000); // 50k original + 50k extra
      assert.equal(saveCalled, true);
    } finally {
      restoreFindPk();
    }
  });

  await t.test("List Overtime API success", async () => {
    const mockList = [
      { id: 1, is_overtime: true, license_plate: "30A-111" }
    ];

    const restoreFindAll = patchMethod(ParkingReservation, "findAll", async () => mockList);

    try {
      const res = await request(app)
        .get("/api/parking/overtime")
        .set("Authorization", `Bearer ${validToken}`);
        
      assert.equal(res.status, 200);
      assert.equal(res.body.data.overtime_reservations.length, 1);
      assert.equal(res.body.data.overtime_reservations[0].license_plate, "30A-111");
    } finally {
      restoreFindAll();
    }
  });
});
