import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  settlementKeyFor,
  crc16Ccitt,
  buildPromptPayPayload,
  calculateBalances,
  calculateSettlements
} = require("../calculator.js");

const approx = (actual, expected, eps = 0.01) => {
  assert.ok(
    Math.abs(actual - expected) < eps,
    `Expected ~${expected}, got ${actual}`
  );
};

test("headcount weighted split distributes proportionally", () => {
  const members = [
    { id: "a", name: "Alice", headcount: 1 },
    { id: "b", name: "Boy & Gam", headcount: 2 }
  ];
  const expenses = [
    { id: "e1", payerId: "b", amount: 900, participantIds: ["a", "b"], splitMode: "headcount" }
  ];
  const balances = calculateBalances(members, expenses);
  const alice = balances.find((b) => b.member.id === "a");
  const couple = balances.find((b) => b.member.id === "b");

  approx(alice.totalPaid, 0);
  approx(alice.actualCost, 300);
  approx(alice.netBalance, -300);

  approx(couple.totalPaid, 900);
  approx(couple.actualCost, 600);
  approx(couple.netBalance, 300);
});

test("exact split assigns explicit amounts per participant", () => {
  const members = [
    { id: "a", name: "A", headcount: 1 },
    { id: "b", name: "B", headcount: 1 },
    { id: "c", name: "C", headcount: 1 }
  ];
  const expenses = [
    {
      id: "e1",
      payerId: "a",
      amount: 500,
      participantIds: ["a", "b", "c"],
      splitMode: "exact",
      splitValues: { a: 100, b: 150, c: 250 }
    }
  ];
  const balances = calculateBalances(members, expenses);
  approx(balances[0].netBalance, 400);
  approx(balances[1].netBalance, -150);
  approx(balances[2].netBalance, -250);
});

test("shares split divides according to ratios", () => {
  const members = [
    { id: "a", name: "A", headcount: 1 },
    { id: "b", name: "B", headcount: 1 }
  ];
  const expenses = [
    {
      id: "e1",
      payerId: "a",
      amount: 300,
      participantIds: ["a", "b"],
      splitMode: "shares",
      splitValues: { a: 1, b: 2 }
    }
  ];
  const balances = calculateBalances(members, expenses);
  approx(balances[0].actualCost, 100);
  approx(balances[1].actualCost, 200);
  approx(balances[0].netBalance, 200);
  approx(balances[1].netBalance, -200);
});

test("exact/shares with zero values safely fall back to headcount split", () => {
  const members = [
    { id: "a", name: "A", headcount: 1 },
    { id: "b", name: "B", headcount: 1 }
  ];
  const exactRes = calculateBalances(members, [
    { id: "e1", payerId: "a", amount: 200, participantIds: ["a", "b"], splitMode: "exact", splitValues: {} }
  ]);
  approx(exactRes[0].actualCost, 100);
  approx(exactRes[1].actualCost, 100);

  const shareRes = calculateBalances(members, [
    { id: "e2", payerId: "b", amount: 200, participantIds: ["a", "b"], splitMode: "shares", splitValues: { a: 0, b: 0 } }
  ]);
  approx(shareRes[0].actualCost, 100);
  approx(shareRes[1].actualCost, 100);
});

test("settlements minimize transfers and balance net sums to zero", () => {
  const members = [
    { id: "a", name: "A", headcount: 1 },
    { id: "b", name: "B", headcount: 1 },
    { id: "c", name: "C", headcount: 1 },
    { id: "d", name: "D", headcount: 1 }
  ];
  const expenses = [
    { id: "e1", payerId: "a", amount: 400, participantIds: ["a", "b", "c", "d"] },
    { id: "e2", payerId: "b", amount: 800, participantIds: ["a", "b", "c", "d"] }
  ];
  const balances = calculateBalances(members, expenses);
  const sumNet = balances.reduce((s, b) => s + b.netBalance, 0);
  approx(sumNet, 0);

  // Each owes 300: A=+100, B=+500, C=-300, D=-300 => 3 transfers totaling 600
  const transfers = calculateSettlements(balances);
  assert.equal(transfers.length, 3);
  const totalTransferred = transfers.reduce((s, t) => s + t.amount, 0);
  approx(totalTransferred, 600);

  // Even 2-creditor / 2-debtor case: A=+300, B=+300, C=-300, D=-300 => 2 transfers totaling 600
  const evenBalances = calculateBalances(members, [
    { id: "e1", payerId: "a", amount: 600, participantIds: ["a", "b", "c", "d"] },
    { id: "e2", payerId: "b", amount: 600, participantIds: ["a", "b", "c", "d"] }
  ]);
  const evenTransfers = calculateSettlements(evenBalances);
  assert.equal(evenTransfers.length, 2);
  approx(evenTransfers.reduce((s, t) => s + t.amount, 0), 600);
});

test("balanced group produces zero transfers", () => {
  const members = [
    { id: "a", name: "A", headcount: 1 },
    { id: "b", name: "B", headcount: 1 }
  ];
  const balances = calculateBalances(members, [
    { id: "e1", payerId: "a", amount: 100, participantIds: ["a", "b"] },
    { id: "e2", payerId: "b", amount: 100, participantIds: ["a", "b"] }
  ]);
  assert.deepEqual(calculateSettlements(balances), []);
});

test("PromptPay EMVCo payload handles mobile, national ID, e-wallet, and invalid targets", () => {
  const mobilePayload = buildPromptPayPayload("081-234-5678", 123.45);
  assert.ok(mobilePayload.startsWith("000201010212"));
  assert.ok(mobilePayload.includes("01130066812345678"));
  assert.ok(mobilePayload.includes("5406123.45"));
  assert.equal(mobilePayload.slice(-4), crc16Ccitt(mobilePayload.slice(0, -4)));

  const nidPayload = buildPromptPayPayload("1234567890123", 0);
  assert.ok(nidPayload.startsWith("000201010211")); // static QR
  assert.ok(nidPayload.includes("02131234567890123"));
  assert.equal(nidPayload.slice(-4), crc16Ccitt(nidPayload.slice(0, -4)));

  const ewalletPayload = buildPromptPayPayload("123456789012345", 50);
  assert.ok(ewalletPayload.includes("0315123456789012345"));
  assert.equal(ewalletPayload.slice(-4), crc16Ccitt(ewalletPayload.slice(0, -4)));

  assert.equal(buildPromptPayPayload("12345", 100), "");
  assert.equal(settlementKeyFor("m1", "m2"), "m1__m2");
});
