import mongoose from "mongoose";

const { Schema } = mongoose;

// ======================================================
// CHECKLIST ITEM (matches the physical form)
// ======================================================
const checklistItemSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
    },
    label: {
      type: String,
      required: true,
      trim: true,
    },
    // ok = checked/tick
    // not_ok = unchecked / problem
    // damaged = visible damage
    // missing = item not present
    status: {
      type: String,
      enum: ["ok", "not_ok", "damaged", "missing"],
      default: "ok",
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },
  },
  { _id: false }
);

// ======================================================
// DEFAULT CHECKLIST (exact points from the paper)
// ======================================================
export const DEFAULT_CHECKLIST = [
  // Left column
  { key: "external_cleanliness", label: "External Cleanliness" },
  { key: "internal_cleanliness", label: "Internal Cleanliness" },
  { key: "music_system", label: "Music System" },
  { key: "air_conditioning", label: "Air Conditioning" },
  { key: "spare_tyre_tools", label: "Spare Tyre & Tools" },
  { key: "wipers", label: "Wipers" },
  { key: "headlights_indicators", label: "Head Lights & Indicators" },

  // Right column
  { key: "side_mirrors", label: "Side Mirrors" },
  { key: "rear_view_mirror", label: "Rear view Mirror" },
  { key: "car_dashboard", label: "Car Dashboard" },
  { key: "brakes", label: "Brakes" },
  { key: "rim_tire", label: "Rim & Tire" },
  { key: "hub_caps", label: "Hub Caps" },
  { key: "cigarette_lighter", label: "Cigarettes Lighter" },
];

// ======================================================
// CAR INSPECTION SCHEMA
// ======================================================
const carInspectionSchema = new Schema(
  {
    // --------------------------------------------------
    // BUSINESS & RELATIONSHIPS
    // --------------------------------------------------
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

    // --------------------------------------------------
    // INSPECTION DETAILS
    // --------------------------------------------------
    type: {
      type: String,
      enum: ["issue", "return"],
      required: true,
      immutable: true,
    },

    inspectionDate: {
      type: Date,
      default: Date.now,
      required: true,
    },

    meterReading: {
      type: Number,
      required: true,
      min: 0,
    },

    fuelLevel: {
      type: String,
      enum: ["Empty", "1/4", "1/2", "3/4", "Full"],
      required: true,
    },

    condition: {
      type: String,
      enum: ["excellent", "good", "fair", "damaged"],
      default: "good",
    },

    // --------------------------------------------------
    // CHECKLIST (matches the physical paper)
    // --------------------------------------------------
    checklist: {
      type: [checklistItemSchema],
      default: () =>
        DEFAULT_CHECKLIST.map((item) => ({
          key: item.key,
          label: item.label,
          status: "ok",
          notes: "",
        })),
    },

    // --------------------------------------------------
    // INSPECTION IMAGES
    // --------------------------------------------------
    photos: {
      type: [String],
      default: [],
    },

    photoPublicIds: {
      type: [String],
      default: [],
      select: false,
    },

    // --------------------------------------------------
    // CONDITION NOTES
    // --------------------------------------------------
    damageNotes: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },

    notes: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },

    // --------------------------------------------------
    // RETURN INSPECTION CHARGES
    // --------------------------------------------------
    extraKilometers: {
      type: Number,
      min: 0,
      default: 0,
    },

    extraKmCharges: {
      type: Number,
      min: 0,
      default: 0,
    },

    extraDayCharges: {
      type: Number,
      min: 0,
      default: 0,
    },

    lateCharges: {
      type: Number,
      min: 0,
      default: 0,
    },

    damageCharges: {
      type: Number,
      min: 0,
      default: 0,
    },

    fuelCharges: {
      type: Number,
      min: 0,
      default: 0,
    },

    // --------------------------------------------------
    // STATUS & AUDIT
    // --------------------------------------------------
    status: {
      type: String,
      enum: ["finalized"],
      default: "finalized",
    },

    inspectedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  }
);

// ======================================================
// DATABASE INDEXES
// ======================================================
carInspectionSchema.index(
  { businessId: 1, bookingId: 1, type: 1 },
  { unique: true }
);

carInspectionSchema.index({
  businessId: 1,
  carId: 1,
  inspectionDate: -1,
});

carInspectionSchema.index({
  businessId: 1,
  inspectionDate: -1,
});

// ======================================================
// EXPORT MODEL
// ======================================================
export default mongoose.models.CarInspection ||
  mongoose.model("CarInspection", carInspectionSchema);
