process.env.NODE_ENV = "test";
require("dotenv").config = () => ({});

const assert = require("node:assert/strict");
const { Pool } = require("pg");

const database = require("../src/config/database");
const testDatabaseUrl = process.env.TEMPLATE_TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error("Set TEMPLATE_TEST_DATABASE_URL to an isolated PostgreSQL test database.");
}

async function main() {
  const pool = new Pool({ connectionString: testDatabaseUrl, max: 1 });
  const client = await pool.connect();
  await client.query("BEGIN");
  database.query = (sql, values) => client.query(sql, values);
  const service = require("../src/modules/templates/templates.service");

  const adminId = "00000000-0000-4000-8000-000000000101";
  const customerId = "00000000-0000-4000-8000-000000000102";
  const categoryId = "00000000-0000-4000-8000-000000000103";
  const productId = "00000000-0000-4000-8000-000000000104";
  const existingDesignId = "00000000-0000-4000-8000-000000000105";
  const inactiveProductId = "00000000-0000-4000-8000-000000000106";

  try {
    await client.query("INSERT INTO users (id) VALUES ($1), ($2)", [adminId, customerId]);
    await client.query("INSERT INTO categories (id, name, slug, active) VALUES ($1, 'Race', 'race', TRUE)", [categoryId]);
    await client.query(
      `INSERT INTO products (id, category_id, name, slug, active, archived_at)
       VALUES ($1, $2, 'Race Number', 'race-number', TRUE, NULL),
              ($3, $2, 'Inactive Product', 'inactive-product', FALSE, NULL)`,
      [productId, categoryId, inactiveProductId]
    );
    await client.query(
      `INSERT INTO designs (
         id, user_id, product_id, name, canvas_json, canvas_width, canvas_height,
         printable_area, assets, version, status
       ) VALUES ($1,$2,$3,'Existing design','{"objects":[]}'::jsonb,720,480,
                 '{"sizeLabel":"Standard"}'::jsonb,'[]'::jsonb,1,'draft')`,
      [existingDesignId, customerId, productId]
    );

    const template = await service.createTemplate(adminId, {
      name: "Race starter",
      productId,
      canvasJson: { objects: [{ type: "textbox", text: "RACE" }] },
      canvasWidth: 720,
      canvasHeight: 480,
      printableArea: { sizeLabel: "Standard" },
    });
    assert.equal(template.status, "draft");
    assert.equal(template.productId, productId);
    assert.deepEqual(await service.listAvailableTemplates(productId), []);
    assert.deepEqual(await service.listAvailableTemplates(inactiveProductId), []);
    await assert.rejects(
      service.createTemplate(adminId, {
        name: "Unavailable product",
        productId: inactiveProductId,
        canvasJson: { objects: [] },
      }),
      (error) => error.statusCode === 422
    );

    await client.query("UPDATE products SET active = FALSE WHERE id = $1", [productId]);
    await assert.rejects(
      service.updateTemplate(template.id, { status: "published" }),
      (error) => error.statusCode === 422
    );
    await client.query("UPDATE products SET active = TRUE WHERE id = $1", [productId]);

    const published = await service.updateTemplate(template.id, {
      status: "published",
    });
    assert.equal(published.status, "published");
    const visible = await service.listAvailableTemplates(productId);
    assert.equal(visible.length, 1);
    assert.equal(visible[0].id, template.id);
    assert.equal("canvasJson" in visible[0], false);

    await assert.rejects(
      service.updateTemplate(template.id, {
        canvasJson: { objects: [{ type: "image", assetUploadId: "private" }] },
      }),
      (error) => error.statusCode === 422
    );

    const createdDesign = await service.createDesignFromTemplate(
      customerId,
      template.id,
      "Customer race design"
    );
    assert.notEqual(createdDesign.id, existingDesignId);
    assert.equal(createdDesign.userId, customerId);
    assert.equal(createdDesign.productId, productId);
    assert.equal(createdDesign.templateId, template.id);
    assert.deepEqual(createdDesign.canvasJson, template.canvasJson);

    const existingDesign = await client.query(
      "SELECT product_id, template_id, name FROM designs WHERE id = $1",
      [existingDesignId]
    );
    assert.equal(existingDesign.rows[0].product_id, productId);
    assert.equal(existingDesign.rows[0].template_id, null);
    assert.equal(existingDesign.rows[0].name, "Existing design");

    await service.deleteTemplate(template.id);
    const retainedDesign = await client.query(
      "SELECT product_id, template_id FROM designs WHERE id = $1",
      [createdDesign.id]
    );
    assert.equal(retainedDesign.rows[0].template_id, null);
    assert.equal(retainedDesign.rows[0].product_id, productId);

    console.log("Isolated PostgreSQL template integration tests passed.");
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Isolated PostgreSQL template test failed:", error);
  process.exitCode = 1;
});
