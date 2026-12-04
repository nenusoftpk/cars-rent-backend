
import Joi from "joi";

// ======================================================
// COMMON CUSTOMER FIELDS
// ======================================================

const nameField = Joi.string()
  .trim()
  .min(2)
  .max(120)
  .messages({
    "string.empty": "Customer name is required.",
    "string.min": "Customer name must contain at least 2 characters.",
    "string.max": "Customer name cannot exceed 120 characters.",
  });

const phoneRegex = /^(?:\+92|0092|92|0)?3\d{9}$/;

const phoneField = Joi.string()
  .trim()
  .pattern(phoneRegex)
  .messages({
    "string.empty": "Mobile number is required.",
    "string.pattern.base":
      "Enter a valid Pakistani mobile number, for example 03001234567.",
  });

const optionalPhoneField = Joi.string()
  .trim()
  .allow("", null)
  .pattern(phoneRegex)
  .messages({
    "string.pattern.base":
      "Enter a valid Pakistani mobile number.",
  });

const emailField = Joi.string()
  .trim()
  .lowercase()
  .email({ tlds: { allow: false } })
  .allow("", null)
  .messages({
    "string.email": "Please enter a valid email address.",
  });

const cnicField = Joi.string()
  .trim()
  .pattern(/^\d{5}-?\d{7}-?\d$/)
  .allow("", null)
  .messages({
    "string.pattern.base":
      "Enter a valid 13-digit CNIC number.",
  });

const optionalText = (max = 255) =>
  Joi.string().trim().max(max).allow("", null);

const optionalDate = Joi.date()
  .iso()
  .allow(null, "");

// ======================================================
// BOOLEAN FLAGS
// Supports JSON and multipart/form-data
// ======================================================

const booleanFlag = Joi.alternatives().try(
  Joi.boolean(),
  Joi.string().valid(
    "true",
    "false",
    "1",
    "0",
    "on",
    "off",
    "yes",
    "no"
  )
);

// ======================================================
// GUARANTOR FIELDS
// ======================================================

const guarantorFields = (n) => ({
  [`guarantor${n}Enabled`]: booleanFlag,

  [`guarantor${n}Name`]: Joi.string()
    .trim()
    .min(2)
    .max(120)
    .allow("", null),

  [`guarantor${n}Mobile`]: optionalPhoneField,

  [`guarantor${n}FatherName`]: optionalText(120),

  [`guarantor${n}CurrentAddress`]: optionalText(500),

  [`guarantor${n}PermanentAddress`]: optionalText(500),

  [`guarantor${n}BiometricConsent`]: booleanFlag,
});

// ======================================================
// CUSTOMER FIELDS
// Must match EDITABLE_FIELDS in controller
// ======================================================

const customerFields = {
  customerCode: optionalText(50),

  name: nameField,

  mobile: phoneField,

  phone: phoneField,

  alternatePhone: optionalPhoneField,

  email: emailField,

  gender: Joi.string()
    .valid("male", "female", "other", "")
    .allow(null),

  type: Joi.string()
    .valid("Regular", "VIP", "Corporate", "")
    .allow(null),

  fatherName: optionalText(120),

  currentAddress: optionalText(500),

  permanentAddress: optionalText(500),

  city: optionalText(100),

  cnic: cnicField,

  licenseNo: optionalText(80),

  licenseNumber: optionalText(80),

  licenseExpiry: optionalDate,

  openingBalance: Joi.number()
    .min(0)
    .max(999999999999)
    .messages({
      "number.base": "Opening balance must be a number.",
      "number.min": "Opening balance cannot be negative.",
    }),

  notes: optionalText(2000),

  status: Joi.string()
    .valid(
      "active",
      "inactive",
      "blocked",
      "Active",
      "Inactive",
      "Blocked"
    ),

  // Biometric consent is NOT a database customer field.
  // It is used by processCustomerFingerprint().
  biometricConsent: booleanFlag,

  // Guarantors
  ...guarantorFields(1),
  ...guarantorFields(2),
};

// ======================================================
// SHARED VALIDATION
// ======================================================

const validateCustomerAliases = (value, helpers) => {
  if (
    value.mobile &&
    value.phone &&
    value.mobile !== value.phone
  ) {
    return helpers.error("any.custom", {
      message: "Mobile and phone cannot have different values.",
    });
  }

  if (
    value.licenseNo &&
    value.licenseNumber &&
    value.licenseNo !== value.licenseNumber
  ) {
    return helpers.error("any.custom", {
      message: "Driving licence numbers cannot be different.",
    });
  }

  return value;
};

// ======================================================
// CREATE CUSTOMER
// ======================================================

export const createCustomerSchema = Joi.object({
  ...customerFields,

  name: nameField.required(),

  currentAddress: Joi.string()
    .trim()
    .min(1)
    .max(500)
    .required()
    .messages({
      "string.empty": "Current address is required.",
      "any.required": "Current address is required.",
      "string.max":
        "Current address cannot exceed 500 characters.",
    }),
})
  .or("mobile", "phone")
  .custom(validateCustomerAliases)
  .messages({
    "object.missing": "Mobile number is required.",
    "any.custom": "{{#message}}",
  });

// ======================================================
// UPDATE CUSTOMER
// Partial updates are allowed.
// Empty body is allowed for file-only updates.
// ======================================================

export const updateCustomerSchema = Joi.object({
  ...customerFields,
})
  .min(0)
  .custom(validateCustomerAliases)
  .messages({
    "any.custom": "{{#message}}",
  });
