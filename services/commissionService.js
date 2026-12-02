// services/commissionService.js
import mongoose from "mongoose";
import Booking from "../models/Booking.js";
import Expense from "../models/Expense.js";
import Car from "../models/Car.js";
import CommissionLedger from "../models/CommissionLedger.js";
import OwnerPayout from "../models/OwnerPayout.js";
import { tenantOnly } from "./scope.js";
import { fail } from "../utils/http.js";

const cents = (v) => Math.round((Number(v) || 0) * 100);
const money = (c) => Math.round(c) / 100;

const ELIGIBLE_EXPENSE_CATEGORIES = new Set([
  "fuel",
  "repair",
  "service",
  "oil_change",
  "tyres",
  "brakes",
  "inspection",
  "damage", // if you ever add it
]);

/**
 * Build the permanent commission snapshot from a Car document.
 * Call this on every create / update / car-change while booking is still reserved.
 */
export function buildCommissionSnapshot(car) {
  if (!car) {
    return {
      ownershipType: "business_owned",
      carOwner: { name: "", mobile: "", address: "" },
      businessPercentage: 0,
      ownerPercentage: 100,
      commissionType: "per_booking",
      snapshotAt: new Date(),
    };
  }

  const ownershipType = car.ownershipType || "business_owned";
  const businessPercentage =
    ownershipType === "commission"
      ? Math.max(0, Math.min(100, Number(car.commissionSettings?.businessPercentage ?? 25)))
      : 0;

  return {
    ownershipType,
    carOwner: {
      name: car.carOwner?.name || "",
      mobile: car.carOwner?.mobile || "",
      address: car.carOwner?.address || "",
    },
    businessPercentage,
    ownerPercentage: ownershipType === "commission" ? 100 - businessPercentage : 100,
    commissionType: car.commissionSettings?.commissionType || "per_booking",
    snapshotAt: new Date(),
  };
}

/**
 * Calculate final commission for a completed booking.
 * Uses finalized rental charges (NOT customer payments).
 * Excludes security deposits and driver payments.
 */
export async function calculateBookingCommission(req, booking, session = null) {
  const snapshot = booking.commissionSnapshot || {};

  // Business-owned → zero owner commission
  if (snapshot.ownershipType !== "commission") {
    return {
      ownershipType: "business_owned",
      eligibleRentalIncome: 0,
      eligibleExpenses: 0,
      netProfit: 0,
      businessShare: 0,
      ownerShare: 0,
      businessPercentage: 0,
      ownerPercentage: 100,
      commissionType: "per_booking",
      rentalDays: 0,
    };
  }

  // 1. Eligible rental income = final totalAmount (already excludes security)
  //    totalAmount already contains rentalAmount + extras - discount
  const eligibleRentalIncomeCents = cents(booking.totalAmount);

  // 2. Eligible booking expenses (only those linked to this booking + allowed categories)
  //    Never include driver_payment or owner payouts
  const expenses = await Expense.find({
    ...tenantOnly(req),
    bookingId: booking._id,
    category: { $in: [...ELIGIBLE_EXPENSE_CATEGORIES] },
  })
    .session(session)
    .lean();

  let eligibleExpensesCents = expenses.reduce((sum, e) => sum + cents(e.amount), 0);

  // 3. Optional per-day allocation
  const commissionType = snapshot.commissionType || "per_booking";
  let rentalDays = 1;

  if (commissionType === "per_day") {
    const start = new Date(booking.actualPickupDate || booking.pickupDate);
    const end = new Date(booking.actualReturnDate || booking.returnDate);
    const ms = Math.max(0, end.getTime() - start.getTime());
    rentalDays = Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)));
    // For true per-day we keep the full amounts but store the day count
    // (income & expenses are already final; we just record the basis)
  }

  const netProfitCents = Math.max(0, eligibleRentalIncomeCents - eligibleExpensesCents);
  const businessPct = Number(snapshot.businessPercentage || 0);
  const businessShareCents = Math.round((netProfitCents * businessPct) / 100);
  const ownerShareCents = netProfitCents - businessShareCents;

  return {
    ownershipType: "commission",
    eligibleRentalIncome: money(eligibleRentalIncomeCents),
    eligibleExpenses: money(eligibleExpensesCents),
    netProfit: money(netProfitCents),
    businessShare: money(businessShareCents),
    ownerShare: money(ownerShareCents),
    businessPercentage: businessPct,
    ownerPercentage: Number(snapshot.ownerPercentage || 100 - businessPct),
    commissionType,
    rentalDays,
    carOwner: snapshot.carOwner || { name: "", mobile: "", address: "" },
  };
}

/**
 * Create (or return existing) immutable ledger entry for a completed booking.
 * Idempotent – safe to call multiple times.
 */
export async function finalizeCommissionLedger(req, booking, session) {
  if (booking.status !== "completed") {
    return null;
  }

  // Already finalized?
  const existing = await CommissionLedger.findOne({
    ...tenantOnly(req),
    bookingId: booking._id,
  }).session(session);

  if (existing) {
    return existing; // never mutate historical record
  }

  const calc = await calculateBookingCommission(req, booking, session);

  if (calc.ownershipType !== "commission" || calc.ownerShare <= 0) {
    return null; // nothing to pay the owner
  }

  const [ledger] = await CommissionLedger.create(
    [
      {
        businessId: req.tenant.businessId,
        bookingId: booking._id,
        carId: booking.carId,
        ownershipType: "commission",
        carOwner: calc.carOwner,
        commissionType: calc.commissionType,
        businessPercentage: calc.businessPercentage,
        ownerPercentage: calc.ownerPercentage,
        eligibleRentalIncome: calc.eligibleRentalIncome,
        eligibleExpenses: calc.eligibleExpenses,
        netProfit: calc.netProfit,
        businessShare: calc.businessShare,
        ownerShare: calc.ownerShare,
        rentalDays: calc.rentalDays,
        ownerPaid: 0,
        ownerRemaining: calc.ownerShare,
        status: "pending",
        finalizedAt: new Date(),
        createdBy: req.tenant.userId,
      },
    ],
    { session }
  );

  return ledger;
}

/**
 * Recalculate remaining balances after a payout (called inside payout transaction)
 */
export async function refreshLedgerBalances(req, ledgerIds, session) {
  for (const ledgerId of ledgerIds) {
    const ledger = await CommissionLedger.findOne({
      _id: ledgerId,
      ...tenantOnly(req),
    }).session(session);

    if (!ledger) continue;

    const payouts = await OwnerPayout.find({
      ...tenantOnly(req),
      "allocations.ledgerId": ledger._id,
      status: "completed",
    })
      .session(session)
      .lean();

    let paidCents = 0;
    for (const p of payouts) {
      for (const a of p.allocations || []) {
        if (String(a.ledgerId) === String(ledger._id)) {
          paidCents += cents(a.amount);
        }
      }
    }

    const ownerShareCents = cents(ledger.ownerShare);
    const remainingCents = Math.max(0, ownerShareCents - paidCents);

    ledger.ownerPaid = money(paidCents);
    ledger.ownerRemaining = money(remainingCents);
    ledger.status =
      remainingCents <= 0 ? "paid" : paidCents > 0 ? "partially_paid" : "pending";

    await ledger.save({ session });
  }
}