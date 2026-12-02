import mongoose from "mongoose";
const { Schema } = mongoose;

const allocationSchema = new Schema(
  {
    ledgerId: {
      type: Schema.Types.ObjectId,
      ref: "CommissionLedger",
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0.01,
    },
  },
  { _id: false }
);

const ownerPayoutSchema = new Schema(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      immutable: true,
      index: true,
    },

    payoutNumber: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },

    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },

    // Who we paid
    carOwner: {
      name: { type: String, trim: true, required: true },
      mobile: { type: String, trim: true, required: true },
      address: { type: String, trim: true, default: "" },
    },

    // Optional: limit to one car
    carId: {
      type: Schema.Types.ObjectId,
      ref: "Car",
      default: null,
    },

    amount: {
      type: Number,
      required: true,
      min: 0.01,
      immutable: true,
    },

    method: {
      type: String,
      enum: ["cash", "bank", "jazzcash", "easypaisa", "card", "other"],
      required: true,
      immutable: true,
    },

    paymentDate: {
      type: Date,
      default: Date.now,
      immutable: true,
    },

    reference: {
      type: String,
      trim: true,
      default: "",
      immutable: true,
    },

    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
      immutable: true,
    },

    // Which ledger lines this payout settles
    allocations: {
      type: [allocationSchema],
      required: true,
      validate: {
        validator: (v) => Array.isArray(v) && v.length > 0,
        message: "At least one allocation is required.",
      },
    },

    status: {
      type: String,
      enum: ["completed", "void"],
      default: "completed",
    },

    paidBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },

    voidReason: { type: String, trim: true, default: "" },
    voidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    voidedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);

ownerPayoutSchema.index({ businessId: 1, payoutNumber: 1 }, { unique: true });
ownerPayoutSchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });
ownerPayoutSchema.index({ businessId: 1, paymentDate: -1 });
ownerPayoutSchema.index({ businessId: 1, "carOwner.mobile": 1, paymentDate: -1 });
ownerPayoutSchema.index({ businessId: 1, carId: 1, paymentDate: -1 });

export default mongoose.models.OwnerPayout ||
  mongoose.model("OwnerPayout", ownerPayoutSchema);