import mongoose from "mongoose";
import { randomBytes } from "node:crypto";

import CommissionLedger from "../models/CommissionLedger.js";
import OwnerPayout from "../models/OwnerPayout.js";
import Booking from "../models/Booking.js";
import Car from "../models/Car.js";

import { wrap, send, fail, paging, dateWindow } from "../utils/http.js";
import { tenantOnly, scope, requireAdmin } from "../services/scope.js";
import { refreshLedgerBalances } from "../services/commissionService.js";

// ======================================================
// HELPERS
// ======================================================

const money = (value) => Math.round((Number(value) || 0) * 100) / 100;
const cents = (value) => Math.round((Number(value) || 0) * 100);
const id = (value) => String(value?._id || value || "");
const tenant = (req) => tenantOnly(req);

const makeNumber = (prefix) =>
  `${prefix}-${randomBytes(6).toString("hex").toUpperCase()}`;

const validId = (value, label = "ID") => {
  if (!mongoose.isValidObjectId(value)) {
    throw fail(`Invalid ${label}.`, 400);
  }
};

const isAdmin = (req) =>
  ["admin", "super-admin"].includes(String(req.tenant?.role || "").toLowerCase());

const formatLedger = (ledger) => {
  const l = ledger?.toObject ? ledger.toObject() : { ...ledger };
  return {
    ...l,
    id: id(l._id),
    bookingId: id(l.bookingId),
    carId: id(l.carId),
    ownerName: l.carOwner?.name || "",
    ownerMobile: l.carOwner?.mobile || "",
    ownerAddress: l.carOwner?.address || "",
  };
};

const formatPayout = (payout) => {
  const p = payout?.toObject ? payout.toObject() : { ...payout };
  return {
    ...p,
    id: id(p._id),
    carId: p.carId ? id(p.carId) : null,
    ownerName: p.carOwner?.name || "",
    ownerMobile: p.carOwner?.mobile || "",
    allocations: (p.allocations || []).map((a) => ({
      ledgerId: id(a.ledgerId),
      amount: a.amount,
    })),
  };
};

// ======================================================
// 1. LIST COMMISSION LEDGER
// GET /api/v1/commissions
// ======================================================

export const listCommissions = wrap(async (req, res) => {
  if (!isAdmin(req)) {
    throw fail("Only administrators can view commission records.", 403);
  }

  const filter = {
    ...tenant(req),
    ...dateWindow(req.query, "finalizedAt"),
  };

  const { status, carId, ownerMobile, search } = req.query;

  if (status) {
    const allowed = ["pending", "partially_paid", "paid"];
    if (!allowed.includes(status)) {
      throw fail("Invalid status. Allowed: pending, partially_paid, paid.", 400);
    }
    filter.status = status;
  }

  if (carId) {
    validId(carId, "car ID");
    filter.carId = carId;
  }

  if (ownerMobile) {
    filter["carOwner.mobile"] = String(ownerMobile).trim();
  }

  if (search?.trim()) {
    const regex = new RegExp(
      String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i"
    );
    filter.$or = [
      { "carOwner.name": regex },
      { "carOwner.mobile": regex },
    ];
  }

  const { page, limit } = paging(req.query);

  const [items, total, summary] = await Promise.all([
    CommissionLedger.find(filter)
      .sort({ finalizedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),

    CommissionLedger.countDocuments(filter),

    CommissionLedger.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalOwnerShare: { $sum: "$ownerShare" },
          totalBusinessShare: { $sum: "$businessShare" },
          totalOwnerPaid: { $sum: "$ownerPaid" },
          totalOwnerRemaining: { $sum: "$ownerRemaining" },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const s = summary[0] || {};

  send(res, {
    items: items.map(formatLedger),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    summary: {
      totalOwnerShare: money(s.totalOwnerShare || 0),
      totalBusinessShare: money(s.totalBusinessShare || 0),
      totalOwnerPaid: money(s.totalOwnerPaid || 0),
      totalOwnerRemaining: money(s.totalOwnerRemaining || 0),
      count: s.count || 0,
    },
  });
});

// ======================================================
// 2. GET SINGLE COMMISSION LEDGER
// GET /api/v1/commissions/:id
// ======================================================

export const getCommission = wrap(async (req, res) => {
  if (!isAdmin(req)) {
    throw fail("Only administrators can view commission records.", 403);
  }

  validId(req.params.id, "commission ID");

  const ledger = await CommissionLedger.findOne({
    _id: req.params.id,
    ...tenant(req),
  }).lean();

  if (!ledger) {
    throw fail("Commission record not found.", 404);
  }

  // Also load related payouts
  const payouts = await OwnerPayout.find({
    ...tenant(req),
    "allocations.ledgerId": ledger._id,
    status: "completed",
  })
    .sort({ paymentDate: -1 })
    .lean();

  send(res, {
    ...formatLedger(ledger),
    payouts: payouts.map(formatPayout),
  });
});

// ======================================================
// 3. OWNER OUTSTANDING BALANCE
// GET /api/v1/commissions/owner-balance
// ======================================================

export const getOwnerBalance = wrap(async (req, res) => {
  if (!isAdmin(req)) {
    throw fail("Only administrators can view owner balances.", 403);
  }

  const { mobile, carId } = req.query;

  if (!mobile && !carId) {
    throw fail("Please provide owner mobile or carId.", 400);
  }

  const filter = {
    ...tenant(req),
    status: { $in: ["pending", "partially_paid"] },
  };

  if (mobile) {
    filter["carOwner.mobile"] = String(mobile).trim();
  }

  if (carId) {
    validId(carId, "car ID");
    filter.carId = carId;
  }

  const ledgers = await CommissionLedger.find(filter)
    .sort({ finalizedAt: -1 })
    .lean();

  const totalRemaining = ledgers.reduce(
    (sum, l) => sum + Number(l.ownerRemaining || 0),
    0
  );

  const totalOwnerShare = ledgers.reduce(
    (sum, l) => sum + Number(l.ownerShare || 0),
    0
  );

  const totalPaid = ledgers.reduce(
    (sum, l) => sum + Number(l.ownerPaid || 0),
    0
  );

  // Group by owner mobile for convenience
  const byOwner = {};
  for (const l of ledgers) {
    const key = l.carOwner?.mobile || "unknown";
    if (!byOwner[key]) {
      byOwner[key] = {
        ownerName: l.carOwner?.name || "",
        ownerMobile: l.carOwner?.mobile || "",
        ownerAddress: l.carOwner?.address || "",
        remaining: 0,
        paid: 0,
        share: 0,
        count: 0,
        items: [],
      };
    }
    byOwner[key].remaining += Number(l.ownerRemaining || 0);
    byOwner[key].paid += Number(l.ownerPaid || 0);
    byOwner[key].share += Number(l.ownerShare || 0);
    byOwner[key].count += 1;
    byOwner[key].items.push(formatLedger(l));
  }

  send(res, {
    totalRemaining: money(totalRemaining),
    totalOwnerShare: money(totalOwnerShare),
    totalPaid: money(totalPaid),
    owners: Object.values(byOwner).map((o) => ({
      ...o,
      remaining: money(o.remaining),
      paid: money(o.paid),
      share: money(o.share),
    })),
    items: ledgers.map(formatLedger),
  });
});

// ======================================================
// 4. CREATE OWNER PAYOUT
// POST /api/v1/commissions/payouts
// ======================================================

export const createOwnerPayout = wrap(async (req, res) => {
  if (!isAdmin(req)) {
    throw fail("Only administrators can record owner payouts.", 403);
  }

  const {
    allocations, // [{ ledgerId, amount }]
    method,
    paymentDate,
    reference,
    notes,
    idempotencyKey,
    carId,
  } = req.body;

  if (!Array.isArray(allocations) || allocations.length === 0) {
    throw fail("At least one allocation is required.", 400);
  }

  if (!method || !["cash", "bank", "jazzcash", "easypaisa", "card", "other"].includes(method)) {
    throw fail("Valid payment method is required.", 400);
  }

  if (!idempotencyKey || String(idempotencyKey).trim().length < 8) {
    throw fail("A valid idempotencyKey is required.", 400);
  }

  // Check idempotency first
  const existing = await OwnerPayout.findOne({
    ...tenant(req),
    idempotencyKey: String(idempotencyKey).trim(),
  }).lean();

  if (existing) {
    return send(res, formatPayout(existing), "Payout already recorded (idempotent).", 200);
  }

  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      // Validate all ledgers and collect owner info
      let totalAmount = 0;
      let ownerInfo = null;
      const validatedAllocations = [];

      for (const alloc of allocations) {
        validId(alloc.ledgerId, "ledger ID");
        const amount = money(alloc.amount);

        if (amount <= 0) {
          throw fail("Allocation amount must be greater than zero.", 400);
        }

        const ledger = await CommissionLedger.findOne({
          _id: alloc.ledgerId,
          ...tenant(req),
        }).session(session);

        if (!ledger) {
          throw fail(`Commission ledger ${alloc.ledgerId} not found.`, 404);
        }

        if (ledger.status === "paid") {
          throw fail(
            `Ledger ${alloc.ledgerId} is already fully paid.`,
            409
          );
        }

        if (amount > money(ledger.ownerRemaining) + 0.001) {
          throw fail(
            `Allocation exceeds remaining balance of Rs. ${ledger.ownerRemaining} for ledger ${alloc.ledgerId}.`,
            409
          );
        }

        // All allocations must belong to the same owner
        if (!ownerInfo) {
          ownerInfo = {
            name: ledger.carOwner?.name || "",
            mobile: ledger.carOwner?.mobile || "",
            address: ledger.carOwner?.address || "",
          };
        } else if (
          ownerInfo.mobile &&
          ledger.carOwner?.mobile &&
          ownerInfo.mobile !== ledger.carOwner.mobile
        ) {
          throw fail(
            "All allocations in one payout must belong to the same car owner.",
            400
          );
        }

        validatedAllocations.push({
          ledgerId: ledger._id,
          amount,
        });
        totalAmount += amount;
      }

      if (!ownerInfo?.name || !ownerInfo?.mobile) {
        throw fail("Owner details are missing on the selected ledgers.", 400);
      }

      const [payout] = await OwnerPayout.create(
        [
          {
            businessId: req.tenant.businessId,
            payoutNumber: makeNumber("OPY"),
            idempotencyKey: String(idempotencyKey).trim(),
            carOwner: ownerInfo,
            carId: carId || null,
            amount: money(totalAmount),
            method,
            paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
            reference: String(reference || "").trim(),
            notes: String(notes || "").trim().slice(0, 1000),
            allocations: validatedAllocations,
            status: "completed",
            paidBy: req.tenant.userId,
          },
        ],
        { session }
      );

      // Refresh balances on all affected ledgers
      await refreshLedgerBalances(
        req,
        validatedAllocations.map((a) => a.ledgerId),
        session
      );

      return payout;
    });

    send(res, formatPayout(result), "Owner payout recorded successfully.", 201);
  } finally {
    await session.endSession();
  }
});

// ======================================================
// 5. LIST OWNER PAYOUTS
// GET /api/v1/commissions/payouts
// ======================================================

export const listOwnerPayouts = wrap(async (req, res) => {
  if (!isAdmin(req)) {
    throw fail("Only administrators can view owner payouts.", 403);
  }

  const filter = {
    ...tenant(req),
    ...dateWindow(req.query, "paymentDate"),
  };

  const { status, ownerMobile, carId } = req.query;

  if (status) {
    if (!["completed", "void"].includes(status)) {
      throw fail("Invalid status.", 400);
    }
    filter.status = status;
  }

  if (ownerMobile) {
    filter["carOwner.mobile"] = String(ownerMobile).trim();
  }

  if (carId) {
    validId(carId, "car ID");
    filter.carId = carId;
  }

  const { page, limit } = paging(req.query);

  const [items, total] = await Promise.all([
    OwnerPayout.find(filter)
      .sort({ paymentDate: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    OwnerPayout.countDocuments(filter),
  ]);

  send(res, {
    items: items.map(formatPayout),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// ======================================================
// 6. VOID OWNER PAYOUT
// PATCH /api/v1/commissions/payouts/:id/void
// ======================================================

export const voidOwnerPayout = wrap(async (req, res) => {
  if (!isAdmin(req)) {
    throw fail("Only administrators can void owner payouts.", 403);
  }

  validId(req.params.id, "payout ID");

  const reason = String(req.body.reason || "").trim();
  if (reason.length < 3) {
    throw fail("Please provide a reason for voiding the payout.", 400);
  }

  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const payout = await OwnerPayout.findOne({
        _id: req.params.id,
        ...tenant(req),
      }).session(session);

      if (!payout) {
        throw fail("Payout not found.", 404);
      }

      if (payout.status === "void") {
        throw fail("This payout is already voided.", 409);
      }

      payout.status = "void";
      payout.voidReason = reason;
      payout.voidedBy = req.tenant.userId;
      payout.voidedAt = new Date();

      await payout.save({ session });

      // Re-calculate balances of affected ledgers
      const ledgerIds = (payout.allocations || []).map((a) => a.ledgerId);
      await refreshLedgerBalances(req, ledgerIds, session);

      return payout;
    });

    send(res, formatPayout(result), "Owner payout voided successfully.");
  } finally {
    await session.endSession();
  }
});

// ======================================================
// 7. COMMISSION SUMMARY / DASHBOARD
// GET /api/v1/commissions/summary
// ======================================================

export const getCommissionSummary = wrap(async (req, res) => {
  if (!isAdmin(req)) {
    throw fail("Only administrators can view commission summary.", 403);
  }

  const dateFilter = dateWindow(req.query, "finalizedAt");

  const [ledgerSummary, payoutSummary] = await Promise.all([
    CommissionLedger.aggregate([
      { $match: { ...tenant(req), ...dateFilter } },
      {
        $group: {
          _id: null,
          totalBusinessShare: { $sum: "$businessShare" },
          totalOwnerShare: { $sum: "$ownerShare" },
          totalOwnerPaid: { $sum: "$ownerPaid" },
          totalOwnerRemaining: { $sum: "$ownerRemaining" },
          totalRecords: { $sum: 1 },
          pendingCount: {
            $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
          },
          partiallyPaidCount: {
            $sum: { $cond: [{ $eq: ["$status", "partially_paid"] }, 1, 0] },
          },
          paidCount: {
            $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] },
          },
        },
      },
    ]),

    OwnerPayout.aggregate([
      {
        $match: {
          ...tenant(req),
          status: "completed",
          ...dateWindow(req.query, "paymentDate"),
        },
      },
      {
        $group: {
          _id: null,
          totalPaidOut: { $sum: "$amount" },
          payoutCount: { $sum: 1 },
        },
      },
    ]),
  ]);

  const l = ledgerSummary[0] || {};
  const p = payoutSummary[0] || {};

  send(res, {
    period: {
      from: req.query.from || null,
      to: req.query.to || null,
    },
    businessCommissionEarned: money(l.totalBusinessShare || 0),
    ownerCommissionTotal: money(l.totalOwnerShare || 0),
    ownerAmountPaid: money(l.totalOwnerPaid || 0),
    ownerAmountRemaining: money(l.totalOwnerRemaining || 0),
    totalLedgerRecords: l.totalRecords || 0,
    pendingCount: l.pendingCount || 0,
    partiallyPaidCount: l.partiallyPaidCount || 0,
    paidCount: l.paidCount || 0,
    totalPaidOutToOwners: money(p.totalPaidOut || 0),
    payoutCount: p.payoutCount || 0,
  });
});
