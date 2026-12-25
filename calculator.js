/**
 * Trip Expense Calculator — Pure Core Calculation Engine
 * Shared between Browser (window.TripCalc) and Node.js unit tests (module.exports).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TripCalc = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function settlementKeyFor(fromId, toId) {
    return `${fromId}__${toId}`;
  }

  // EMVCo Thai PromptPay QR payload generator + CRC16-CCITT
  function formatEmvTlv(id, value) {
    const str = String(value);
    return `${id}${String(str.length).padStart(2, "0")}${str}`;
  }

  function crc16Ccitt(payload) {
    let crc = 0xffff;
    for (let i = 0; i < payload.length; i++) {
      crc ^= payload.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        if ((crc & 0x8000) !== 0) {
          crc = ((crc << 1) ^ 0x1021) & 0xffff;
        } else {
          crc = (crc << 1) & 0xffff;
        }
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, "0");
  }

  function buildPromptPayPayload(rawTarget, amount = 0) {
    const digits = String(rawTarget || "").replace(/\D/g, "");
    let subId = "";
    let formattedTarget = "";
    if (digits.length === 10 && digits.startsWith("0")) {
      subId = "01";
      formattedTarget = `0066${digits.slice(1)}`;
    } else if (digits.length === 13) {
      subId = "02";
      formattedTarget = digits;
    } else if (digits.length === 15) {
      subId = "03";
      formattedTarget = digits;
    } else {
      return "";
    }

    const numAmt = Number(amount) || 0;
    const merchantInfo =
      formatEmvTlv("00", "A000000677010111") + formatEmvTlv(subId, formattedTarget);

    let payload = "";
    payload += formatEmvTlv("00", "01");
    payload += formatEmvTlv("01", numAmt > 0 ? "12" : "11");
    payload += formatEmvTlv("29", merchantInfo);
    payload += formatEmvTlv("53", "764"); // THB
    if (numAmt > 0) {
      payload += formatEmvTlv("54", numAmt.toFixed(2));
    }
    payload += formatEmvTlv("58", "TH");
    payload += "6304";
    return payload + crc16Ccitt(payload);
  }

  function calculateBalances(members, expenses) {
    if (!members || members.length === 0) return [];

    const paidMap = new Map(members.map((m) => [m.id, 0]));
    const costMap = new Map(members.map((m) => [m.id, 0]));
    const memberById = new Map(members.map((m) => [m.id, m]));

    for (const exp of expenses || []) {
      if (paidMap.has(exp.payerId)) {
        paidMap.set(exp.payerId, (paidMap.get(exp.payerId) || 0) + Number(exp.amount || 0));
      }

      const validParticipants = (exp.participantIds || [])
        .map((id) => memberById.get(id))
        .filter(Boolean);

      if (validParticipants.length === 0) continue;

      const expAmount = Number(exp.amount || 0);
      const splitMode =
        exp.splitMode === "exact" || exp.splitMode === "shares" ? exp.splitMode : "headcount";
      const splitValues =
        exp.splitValues && typeof exp.splitValues === "object" ? exp.splitValues : {};

      if (splitMode === "exact") {
        const assignedTotal = validParticipants.reduce(
          (sum, p) => sum + Math.max(0, Number(splitValues[p.id]) || 0),
          0
        );
        if (assignedTotal > 0) {
          for (const participant of validParticipants) {
            const share = Math.max(0, Number(splitValues[participant.id]) || 0);
            costMap.set(participant.id, (costMap.get(participant.id) || 0) + share);
          }
          continue;
        }
      }

      if (splitMode === "shares") {
        const totalShares = validParticipants.reduce(
          (sum, p) => sum + Math.max(0, Number(splitValues[p.id]) || 0),
          0
        );
        if (totalShares > 0) {
          for (const participant of validParticipants) {
            const w = Math.max(0, Number(splitValues[participant.id]) || 0);
            const share = expAmount * (w / totalShares);
            costMap.set(participant.id, (costMap.get(participant.id) || 0) + share);
          }
          continue;
        }
      }

      const totalWeight = validParticipants.reduce(
        (sum, p) => sum + Math.max(1, Number(p.headcount) || 1),
        0
      );

      if (totalWeight > 0) {
        for (const participant of validParticipants) {
          const weight = Math.max(1, Number(participant.headcount) || 1);
          const share = expAmount * (weight / totalWeight);
          costMap.set(participant.id, (costMap.get(participant.id) || 0) + share);
        }
      }
    }

    return members.map((member) => {
      const totalPaid = paidMap.get(member.id) || 0;
      const actualCost = costMap.get(member.id) || 0;
      return {
        member,
        totalPaid,
        actualCost,
        netBalance: totalPaid - actualCost
      };
    });
  }

  function calculateSettlements(balances) {
    const debtors = (balances || [])
      .filter((b) => b.netBalance < -0.01)
      .map((b) => ({ member: b.member, amount: Math.abs(b.netBalance) }))
      .sort((a, b) => b.amount - a.amount);

    const creditors = (balances || [])
      .filter((b) => b.netBalance > 0.01)
      .map((b) => ({ member: b.member, amount: b.netBalance }))
      .sort((a, b) => b.amount - a.amount);

    const transfers = [];
    let i = 0;
    let j = 0;

    while (i < debtors.length && j < creditors.length) {
      const debtor = debtors[i];
      const creditor = creditors[j];
      const transferAmount = Math.min(debtor.amount, creditor.amount);

      if (transferAmount > 0.01) {
        transfers.push({
          fromMember: debtor.member,
          toMember: creditor.member,
          amount: transferAmount
        });
      }

      debtor.amount -= transferAmount;
      creditor.amount -= transferAmount;

      if (debtor.amount < 0.01) i++;
      if (creditor.amount < 0.01) j++;
    }

    return transfers;
  }

  return {
    settlementKeyFor,
    formatEmvTlv,
    crc16Ccitt,
    buildPromptPayPayload,
    calculateBalances,
    calculateSettlements
  };
});
