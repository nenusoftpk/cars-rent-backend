// commissionRoutes.js
import { Router } from "express";

import authenticate from "../middlewares/auth.middleware.js";
import tenantMiddleware from "../middlewares/tenant.middleware.js";
import checkSubscription from "../middlewares/subscription.middleware.js";
import { checkPermission } from "../middlewares/permission.middleware.js";

import {
  listCommissions,
  getCommission,
  getOwnerBalance,
  createOwnerPayout,
  listOwnerPayouts,
  voidOwnerPayout,
  getCommissionSummary,
} from "../controllers/commissionController.js";

const router = Router();

// ======================================================
// COMMON MIDDLEWARES (same stack as bookings / cars / inspections)
// ======================================================
router.use(
  authenticate,
  tenantMiddleware,
  checkSubscription
);

// ======================================================
// STATIC ROUTES FIRST (must come before /:id)
// ======================================================

// GET /api/v1/commissions
// List all commission ledger records + summary
router.get(
  "/",
  checkPermission("reports.view"),          // or "commissions.view" if you add it later
  listCommissions
);

// GET /api/v1/commissions/summary
// Dashboard totals
router.get(
  "/summary",
  checkPermission("reports.view"),
  getCommissionSummary
);

// GET /api/v1/commissions/owner-balance
// Outstanding balance by owner mobile or car
router.get(
  "/owner-balance",
  checkPermission("reports.view"),
  getOwnerBalance
);

// ======================================================
// OWNER PAYOUTS (static paths)
// ======================================================

// GET /api/v1/commissions/payouts
router.get(
  "/payouts",
  checkPermission("reports.view"),
  listOwnerPayouts
);

// POST /api/v1/commissions/payouts
router.post(
  "/payouts",
  checkPermission("reports.view"),          // only admins can create payouts (controller also checks)
  createOwnerPayout
);

// PATCH /api/v1/commissions/payouts/:id/void
router.patch(
  "/payouts/:id/void",
  checkPermission("reports.view"),
  voidOwnerPayout
);

// ======================================================
// DYNAMIC ROUTES LAST
// ======================================================

// GET /api/v1/commissions/:id
router.get(
  "/:id",
  checkPermission("reports.view"),
  getCommission
);

export default router;