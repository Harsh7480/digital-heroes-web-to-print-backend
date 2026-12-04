const { z } = require("zod");

const addressFields = {
  label: z.string().trim().min(1).max(80).default("Delivery"),
  name: z.string().trim().min(2).max(120),
  line1: z.string().trim().min(2).max(200),
  line2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(120),
  postalCode: z.string().trim().min(2).max(20),
  country: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(40),
  isDefault: z.boolean().optional(),
};

const createAddressSchema = z.object(addressFields);
const updateAddressSchema = z
  .object({
    label: addressFields.label.optional(),
    name: addressFields.name.optional(),
    line1: addressFields.line1.optional(),
    line2: addressFields.line2,
    city: addressFields.city.optional(),
    state: addressFields.state.optional(),
    postalCode: addressFields.postalCode.optional(),
    country: addressFields.country.optional(),
    phone: addressFields.phone.optional(),
    isDefault: addressFields.isDefault,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one address field to update",
  });
const addressIdParamsSchema = z.object({
  id: z.string().uuid("Address id must be a valid UUID"),
});

module.exports = {
  createAddressSchema,
  updateAddressSchema,
  addressIdParamsSchema,
};
