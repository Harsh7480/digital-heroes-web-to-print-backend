process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");

const userId = "00000000-0000-4000-8000-000000000001";
const designId = "00000000-0000-4000-8000-000000000002";
const activeProductId = "00000000-0000-4000-8000-000000000003";
const unavailableProductId = "00000000-0000-4000-8000-000000000004";
let productChecks = 0;
let designRow = {
  id: designId,
  user_id: userId,
  product_id: unavailableProductId,
  name: "Saved design",
  canvas_json: { objects: [] },
  canvas_width: 720,
  canvas_height: 720,
  printable_area: {},
  assets: [],
  version: 1,
  status: "draft",
};

database.query = async (sql, values = []) => {
  if (sql.includes("FROM products p") && sql.includes("JOIN categories c")) {
    productChecks += 1;
    assert.match(sql, /p\.active = TRUE/);
    assert.match(sql, /p\.archived_at IS NULL/);
    assert.match(sql, /c\.active = TRUE/);
    return {
      rows: values[0] === activeProductId ? [{ id: activeProductId }] : [],
    };
  }
  if (sql.includes("FROM designs d") && sql.includes("WHERE d.id = $1")) {
    return { rows: [designRow] };
  }
  if (sql.includes("INSERT INTO designs")) {
    return { rows: [{ ...designRow, product_id: values[1] }] };
  }
  if (sql.startsWith("UPDATE designs")) {
    if (sql.includes("product_id = $1")) designRow.product_id = values[0];
    if (sql.includes("template_id = NULL")) designRow.template_id = null;
    return { rows: [designRow] };
  }
  throw new Error(`Unexpected database query in test: ${sql}`);
};

async function main() {
  const service = require("../src/modules/designs/designs.service");
  const payload = {
    name: "New design",
    canvasJson: { objects: [] },
  };

  await service.createDesign(userId, { ...payload, productId: activeProductId });
  await assert.rejects(
    service.createDesign(userId, { ...payload, productId: unavailableProductId }),
    (error) => error.statusCode === 422 && error.message === "Active product not found"
  );

  const checksBeforeSavingArchivedDesign = productChecks;
  await service.updateDesign(designId, userId, "customer", {
    productId: unavailableProductId,
    name: "Saved design",
  });
  assert.equal(productChecks, checksBeforeSavingArchivedDesign);

  designRow = { ...designRow, product_id: activeProductId };
  await assert.rejects(
    service.updateDesign(designId, userId, "customer", {
      productId: unavailableProductId,
    }),
    (error) => error.statusCode === 422
  );

  designRow = { ...designRow, product_id: unavailableProductId };
  await assert.rejects(
    service.duplicateDesign(designId, userId, "customer"),
    (error) => error.statusCode === 422
  );

  designRow = {
    ...designRow,
    product_id: unavailableProductId,
    template_id: "00000000-0000-4000-8000-000000000005",
  };
  await service.updateDesign(designId, userId, "customer", {
    productId: activeProductId,
  });
  assert.equal(designRow.product_id, activeProductId);
  assert.equal(
    designRow.template_id,
    null,
    "Changing a template-created design's product should clear its template association"
  );

  console.log(
    "Design product availability tests passed: inactive product assignment is blocked while existing saved designs retain their association."
  );
}

main().catch((error) => {
  console.error("Design product availability test failed:", error);
  process.exitCode = 1;
});
