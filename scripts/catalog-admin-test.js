process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const {
  categoryIdParamsSchema,
  categoryInputSchema,
  updateCategorySchema,
} = require("../src/modules/categories/admin.categories.validation");
const {
  productOptionParamsSchema,
  updateProductOptionSchema,
} = require("../src/modules/products/products.validation");

const categoryId = "00000000-0000-4000-8000-000000000101";
const productId = "00000000-0000-4000-8000-000000000102";
const optionId = "00000000-0000-4000-8000-000000000103";
const categoryRow = {
  id: categoryId,
  name: "Test Category",
  slug: "test-category",
  description: null,
  icon: null,
  sort_order: 2,
  active: true,
  product_count: 0,
};
const optionRow = {
  id: optionId,
  product_id: productId,
  group_type: "size",
  label: "A4",
  multiplier: "1.25",
  price_add: "3.50",
  sort_order: 1,
  active: true,
};

async function main() {
  assert.equal(
    categoryInputSchema.parse({ name: "New Category" }).name,
    "New Category"
  );
  assert.throws(() => categoryInputSchema.parse({ name: "x" }));
  assert.throws(() => updateCategorySchema.parse({}));
  assert.equal(categoryIdParamsSchema.parse({ id: categoryId }).id, categoryId);
  assert.throws(() => productOptionParamsSchema.parse({ id: "invalid", optionId }));
  assert.throws(() => updateProductOptionSchema.parse({ multiplier: 0 }));
  assert.equal(updateProductOptionSchema.parse({ active: false }).active, false);

  const calls = [];
  let duplicateCategory = false;
  let categoryDeleteBlocked = false;
  let deletedOption = false;

  database.query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/INSERT INTO categories/.test(sql)) {
      if (duplicateCategory) {
        throw Object.assign(new Error("unique violation"), { code: "23505" });
      }
      assert.equal(params[1], "new-category");
      return { rows: [{ id: categoryId }] };
    }
    if (/UPDATE categories SET/.test(sql)) return { rows: [{ id: categoryId }] };
    if (/DELETE FROM categories/.test(sql)) {
      return {
        rows: categoryDeleteBlocked ? [] : [{ id: categoryId, name: categoryRow.name, slug: categoryRow.slug }],
      };
    }
    if (/SELECT id FROM categories/.test(sql)) return { rows: [{ id: categoryId }] };
    if (/SELECT c\.\*, COUNT\(p\.id\)::int AS product_count/.test(sql)) {
      return { rows: [{ ...categoryRow }] };
    }
    if (/SELECT COUNT\(\*\)::int AS total\s+FROM products p/.test(sql)) {
      return { rows: [{ total: 0 }] };
    }
    if (/SELECT p\.\*, c\.name AS category_name/.test(sql)) return { rows: [] };
    if (/UPDATE product_options SET/.test(sql)) return { rows: [{ ...optionRow, active: false }] };
    if (/DELETE FROM product_options/.test(sql)) {
      return { rows: deletedOption ? [{ id: optionId }] : [] };
    }
    if (/SELECT id FROM products/.test(sql)) return { rows: [{ id: productId }] };
    if (/SELECT id, product_id, group_type, label, multiplier, price_add, sort_order, active/.test(sql)) {
      return { rows: [{ ...optionRow }] };
    }
    if (/SELECT\s+COUNT\(\*\) FILTER/.test(sql)) {
      return {
        rows: [{
          total_products: 4,
          active_products: 3,
          average_base_price: "25.50",
          active_categories: 2,
        }],
      };
    }
    throw new Error(`Unexpected mocked catalogue query: ${sql}`);
  };

  const categoriesService = require("../src/modules/categories/categories.service");
  const productsService = require("../src/modules/products/products.service");
  const ordersService = require("../src/modules/orders/orders.service");
  const pricingService = require("../src/modules/pricing/pricing.service");

  const created = await categoriesService.createCategory({ name: "New Category" });
  assert.equal(created.slug, "test-category");
  assert.ok(calls.some(({ sql }) => /INSERT INTO categories/.test(sql)));

  const updated = await categoriesService.updateCategory(categoryId, { active: false });
  assert.equal(updated.id, categoryId);
  assert.ok(calls.some(({ sql }) => /UPDATE categories SET/.test(sql)));

  duplicateCategory = true;
  await assert.rejects(
    () => categoriesService.createCategory({ name: "New Category" }),
    (error) => error.statusCode === 409
  );

  categoryDeleteBlocked = true;
  await assert.rejects(
    () => categoriesService.deleteCategory(categoryId),
    (error) => error.statusCode === 409
  );
  assert.ok(calls.some(({ sql }) => /NOT EXISTS \(SELECT 1 FROM products/.test(sql)));
  categoryDeleteBlocked = false;
  assert.equal((await categoriesService.deleteCategory(categoryId)).id, categoryId);

  await productsService.listProducts({ includeInactive: false });
  assert.ok(
    calls.some(({ sql }) => /p\.active = TRUE/.test(sql) && /c\.active = TRUE/.test(sql)),
    "Public product listings must hide products assigned to inactive categories"
  );
  await assert.rejects(
    () => productsService.getProductBySlug("inactive-category-product"),
    (error) => error.statusCode === 404
  );

  let orderProductQuery = "";
  await ordersService.resolveProductId(
    { productSlug: "inactive-category-product" },
    {
      query: async (sql) => {
        orderProductQuery = sql;
        return { rows: [{ id: productId }] };
      },
    }
  );
  assert.match(orderProductQuery, /JOIN categories c/);
  assert.match(orderProductQuery, /c\.active = TRUE/);

  let pricingProductQuery = "";
  await assert.rejects(
    () => pricingService.calculatePrice(
      { productId, quantity: 1 },
      {
        query: async (sql) => {
          pricingProductQuery = sql;
          return { rows: [] };
        },
      }
    ),
    (error) => error.statusCode === 404
  );
  assert.match(pricingProductQuery, /JOIN categories c/);
  assert.match(pricingProductQuery, /c\.active = TRUE/);

  const options = await productsService.listAdminProductOptions(productId);
  assert.equal(options[0].groupType, "size");
  assert.equal(options[0].active, true);

  const changedOption = await productsService.updateProductOption(productId, optionId, { active: false });
  assert.equal(changedOption.active, false);
  assert.ok(
    calls.some(({ sql, params }) => /WHERE id = \$\d+ AND product_id = \$\d+/.test(sql) && params.includes(productId)),
    "Option updates must be scoped to their product"
  );

  deletedOption = true;
  assert.equal((await productsService.deleteProductOption(productId, optionId)).id, optionId);

  const summary = await productsService.getAdminProductSummary();
  assert.equal(summary.totalProducts, 4);
  assert.equal(summary.averageBasePrice, 25.5);
  console.log("Catalogue admin tests passed: validation, category conflicts/deletion safety, scoped option updates, and product summaries.");
}

main().catch((error) => {
  console.error("Catalogue admin tests failed:", error);
  process.exitCode = 1;
});
