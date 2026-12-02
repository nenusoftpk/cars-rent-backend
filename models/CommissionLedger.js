import mongoose from "mongoose";
const { Schema } = mongoose;

const commissionLedgerSchema = new Schema(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      immutable: true,
      index: true,
    },

    bookingId: {
      type: Schema.Types.ObjectId,
      ref: "Booking",
      required: true,
      immutable: true,
      index: true,
    },

    carId: {
      type: Schema.Types.ObjectId,
      ref: "Car",
      required: true,
      immutable: true,
      index: true,
    },

    ownershipType: {
      type: String,
      enum: ["commission"],
      default: "commission",
      immutable: true,
    },

    carOwner: {
      name: { type: String, trim: true, default: "" },
      mobile: { type: String, trim: true, default: "" },
      address: { type: String, trim: true, default: "" },
    },

    commissionType: {
      type: String,
      enum: ["per_booking", "per_day"],
      default: "per_booking",
      immutable: true,
    },

    businessPercentage: { type: Number, min: 0, max: 100, required: true, immutable: true },
    ownerPercentage: { type: Number, min: 0, max: 100, required: true, immutable: true },

    // Finalized numbers (never change after creation)
    eligibleRentalIncome: { type: Number, min: 0, required: true, immutable: true },
    eligibleExpenses: { type: Number, min: 0, required: true, immutable: true },
    netProfit: { type: Number, min: 0, required: true, immutable: true },
    businessShare: { type: Number, min: 0, required: true, immutable: true },
    ownerShare: { type: Number, min: 0, required: true, immutable: true },
    rentalDays: { type: Number, min: 1, default: 1, immutable: true },

    // Settlement tracking (updated only via OwnerPayout)
    ownerPaid: { type: Number, min: 0, default: 0 },
    ownerRemaining: { type: Number, min: 0, default: 0 },

    status: {
      type: String,
      enum: ["pending", "partially_paid", "paid"],
      default: "pending",
      index: true,
    },

    finalizedAt: { type: Date, required: true, immutable: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    notes: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  }
);

// One ledger entry per booking (immutable after finalize)
commissionLedgerSchema.index(
  { businessId: 1, bookingId: 1 },
  { unique: true }
);

commissionLedgerSchema.index({ businessId: 1, carId: 1, finalizedAt: -1 });
commissionLedgerSchema.index({ businessId: 1, status: 1, finalizedAt: -1 });
commissionLedgerSchema.index({
  businessId: 1,
  "carOwner.mobile": 1,
  status: 1,
});

export default mongoose.models.CommissionLedger ||
  mongoose.model("CommissionLedger", commissionLedgerSchema);