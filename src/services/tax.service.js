const env = require("../config/env");
const { roundMoney } = require("../utils/measure");

function calculateGST(taxableAmount, gstRate = env.gstRate) {
  const taxable = Number(taxableAmount);
  const rate = Number(gstRate);
  if (!Number.isFinite(taxable) || taxable < 0) {
    throw new RangeError("Taxable amount must be a non-negative number");
  }
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new RangeError("GST rate must be a decimal between 0 and 1");
  }

  const roundedTaxable = roundMoney(taxable);
  const gstAmount = roundMoney(roundedTaxable * rate);
  return {
    taxableAmount: roundedTaxable,
    gstRate: rate,
    gstAmount,
    totalAmount: roundMoney(roundedTaxable + gstAmount),
  };
}

module.exports = {
  calculateGST,
};
