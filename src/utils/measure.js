const MM_PER_INCH = 25.4;
const POINTS_PER_INCH = 72;

function toMillimeters(value, unit = "mm") {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  switch (String(unit).toLowerCase()) {
    case "cm":
      return numeric * 10;
    case "m":
      return numeric * 1000;
    case "in":
    case "inch":
    case "inches":
      return numeric * MM_PER_INCH;
    case "pt":
      return (numeric / POINTS_PER_INCH) * MM_PER_INCH;
    case "px": {
      const dpi = 300;
      return (numeric / dpi) * MM_PER_INCH;
    }
    case "mm":
    default:
      return numeric;
  }
}

function mmToPoints(mm) {
  return (Number(mm) / MM_PER_INCH) * POINTS_PER_INCH;
}

function mmToPixels(mm, dpi = 300) {
  return Math.max(Math.round((Number(mm) / MM_PER_INCH) * dpi), 1);
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

module.exports = {
  toMillimeters,
  mmToPoints,
  mmToPixels,
  roundMoney,
  round,
  MM_PER_INCH,
  POINTS_PER_INCH,
};
