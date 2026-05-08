const test = require("node:test");
const assert = require("node:assert/strict");

const ReservationPayment = require("../../src/models/ReservationPayment.model");
const ParkingReservation = require("../../src/models/ParkingReservation.model");
const {
  getReservationPrepaidAmount,
} = require("../../src/services/reservationPrepaidService");

const patchMethod = (target, methodName, implementation) => {
  const original = target[methodName];
  target[methodName] = implementation;
  return () => {
    target[methodName] = original;
  };
};

test("Reservation prepaid credit logic", async (t) => {
  await t.test("returns sum of paid ReservationPayment", async () => {
    const restoreFindAll = patchMethod(
      ReservationPayment,
      "findAll",
      async () => [{ amount: "10000" }, { amount: 5000 }],
    );

    const restoreFindByPk = patchMethod(
      ParkingReservation,
      "findByPk",
      async () => {
        throw new Error("findByPk should not be called when payments exist");
      },
    );

    try {
      const result = await getReservationPrepaidAmount(1);
      assert.equal(result.prepaid_amount, 15000);
      assert.equal(result.source, "reservation_payments");
    } finally {
      restoreFindAll();
      restoreFindByPk();
    }
  });

  await t.test(
    "fallbacks to estimated_fee for active reservation",
    async () => {
      const restoreFindAll = patchMethod(
        ReservationPayment,
        "findAll",
        async () => [],
      );

      const restoreFindByPk = patchMethod(
        ParkingReservation,
        "findByPk",
        async () => ({ id: 1, status: "active", estimated_fee: "20000" }),
      );

      try {
        const result = await getReservationPrepaidAmount(1);
        assert.equal(result.prepaid_amount, 20000);
        assert.equal(result.source, "reservation_estimated_fee_fallback");
      } finally {
        restoreFindAll();
        restoreFindByPk();
      }
    },
  );

  await t.test(
    "does not fallback for upcoming/cancelled reservation",
    async () => {
      const restoreFindAll = patchMethod(
        ReservationPayment,
        "findAll",
        async () => [],
      );

      const restoreFindByPk = patchMethod(
        ParkingReservation,
        "findByPk",
        async () => ({ id: 1, status: "upcoming", estimated_fee: "20000" }),
      );

      try {
        const result = await getReservationPrepaidAmount(1);
        assert.equal(result.prepaid_amount, 0);
        assert.equal(result.source, null);
      } finally {
        restoreFindAll();
        restoreFindByPk();
      }
    },
  );

  await t.test("invalid reservation id returns 0", async () => {
    const restoreFindAll = patchMethod(
      ReservationPayment,
      "findAll",
      async () => {
        throw new Error("findAll should not be called for invalid id");
      },
    );

    const restoreFindByPk = patchMethod(
      ParkingReservation,
      "findByPk",
      async () => {
        throw new Error("findByPk should not be called for invalid id");
      },
    );

    try {
      const result = await getReservationPrepaidAmount(null);
      assert.equal(result.prepaid_amount, 0);
      assert.equal(result.source, null);
    } finally {
      restoreFindAll();
      restoreFindByPk();
    }
  });
});
