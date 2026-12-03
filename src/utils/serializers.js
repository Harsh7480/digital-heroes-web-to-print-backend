function camelizeKey(key) {
  return String(key).replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());
}

function camelizeRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) || row instanceof Date) return row;
  const output = {};
  for (const [key, value] of Object.entries(row)) {
    output[camelizeKey(key)] = value;
  }
  return output;
}

function camelizeRows(rows) {
  return Array.isArray(rows) ? rows.map(camelizeRow) : [];
}

function serializeUser(row) {
  if (!row) return null;
  const user = camelizeRow(row);
  delete user.passwordHash;
  return user;
}

function serializeProduct(row) {
  if (!row) return null;
  const product = camelizeRow(row);
  if (product.fromColor !== undefined) {
    product.from = product.fromColor;
    delete product.fromColor;
  }
  if (product.toColor !== undefined) {
    product.to = product.toColor;
    delete product.toColor;
  }
  return product;
}

module.exports = {
  camelizeKey,
  camelizeRow,
  camelizeRows,
  serializeUser,
  serializeProduct,
};
