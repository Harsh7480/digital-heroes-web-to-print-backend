process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const http = require("node:http");
const database = require("../src/config/database");
const storage = require("../src/services/storage.service");
const { createProductSchema, updateProductSchema } = require("../src/modules/products/products.validation");

const productId = "00000000-0000-4000-8000-000000000401";
const imageId = "00000000-0000-4000-8000-000000000402";
const adminId = "00000000-0000-4000-8000-000000000403";
const calls = [];

assert.equal(
  createProductSchema.parse({
    name: "Test Product",
    categoryId: productId,
    basePrice: 10,
    imageUploadId: imageId,
  }).imageUploadId,
  imageId
);
assert.throws(() =>
  updateProductSchema.parse({ imageUploadId: "not-a-uuid" }),
  "Product image references must be UUIDs"
);

database.query = async (sql, params = []) => {
  calls.push({ sql, params });
  if (/SELECT COUNT\(\*\)::int AS total\s+FROM products p/.test(sql)) {
    return { rows: [{ total: 1 }] };
  }
  if (/SELECT p\.\*, c\.name AS category_name/.test(sql)) {
    return {
      rows: [{
        id: productId,
        name: "Current catalogue product",
        slug: "current-catalogue-product",
        category_id: productId,
        category_name: "Print",
        category_slug: "print",
        category_active: true,
        base_price: "10.00",
        active: true,
        archived_at: null,
        metadata: { imageUploadId: imageId },
      }],
    };
  }
  if (/SELECT u\.storage_provider, u\.storage_path/.test(sql)) {
    if (params[0] === "published-product") {
      return {
        rows: [{
          storage_provider: "supabase",
          storage_path: `uploads/${adminId}/image/product.png`,
          original_name: "product.png",
          file_name: "product.png",
          mime_type: "image/png",
        }],
      };
    }
    return { rows: [] };
  }
  if (/SELECT \* FROM uploads WHERE id = \$1/.test(sql)) {
    return {
      rows: [{
        id: imageId,
        user_id: adminId,
        kind: "image",
        deleted_at: null,
        storage_provider: "supabase",
        storage_path: `uploads/${adminId}/image/product.png`,
        original_name: "product.png",
        file_name: "product.png",
        mime_type: "image/png",
      }],
    };
  }
  if (/AS product_images/.test(sql)) {
    return { rows: [{ proofs: 0, order_items: 0, variable_jobs: 0, product_images: 1 }] };
  }
  throw new Error(`Unexpected product image test query: ${sql}`);
};

storage.createDownloadUrl = async () => "https://storage.example.test/signed/product.png";
const app = require("../src/app");
const uploadsService = require("../src/modules/uploads/uploads.service");

function request(server, path) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path }, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
  });
}

async function main() {
  await assert.rejects(
    () => uploadsService.removeUpload(imageId, adminId, "admin"),
    (error) => error.statusCode === 409
  );
  assert.equal(
    calls.some(({ sql }) => /UPDATE uploads SET deleted_at/.test(sql)),
    false,
    "Referenced product images must not be deleted"
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const catalogue = await request(server, "/api/v1/products?search=Current");
    assert.equal(catalogue.status, 200, "The public catalogue should load from the product API");
    assert.equal(catalogue.headers["cache-control"], "no-store");
    const catalogueBody = JSON.parse(catalogue.body);
    assert.equal(catalogueBody.data[0].name, "Current catalogue product");
    assert.match(calls.find(({ sql }) => /SELECT COUNT\(\*\)::int AS total\s+FROM products p/.test(sql)).sql, /p\.active = TRUE/);
    assert.match(calls.find(({ sql }) => /SELECT COUNT\(\*\)::int AS total\s+FROM products p/.test(sql)).sql, /p\.archived_at IS NULL/);
    assert.match(calls.find(({ sql }) => /SELECT COUNT\(\*\)::int AS total\s+FROM products p/.test(sql)).sql, /c\.active = TRUE/);

    const image = await request(server, "/api/v1/products/slug/published-product/image");
    assert.equal(image.status, 302, "Published product images should redirect to signed storage URLs");
    assert.equal(image.headers.location, "https://storage.example.test/signed/product.png");
    assert.equal(image.headers["cache-control"], "public, max-age=60");

    const archived = await request(server, "/api/v1/products/slug/archived-product/image");
    assert.equal(archived.status, 404, "Archived product images must not be publicly accessible");
    const imageQuery = calls.find(({ sql, params }) =>
      params[0] === "published-product" && /storage_provider/.test(sql)
    );
    assert.ok(imageQuery, "Image metadata should be resolved from its product");
    assert.match(imageQuery.sql, /p\.active = TRUE/);
    assert.match(imageQuery.sql, /p\.archived_at IS NULL/);
    assert.match(imageQuery.sql, /c\.active = TRUE/);
    assert.match(imageQuery.sql, /u\.kind = 'image'/);
    assert.match(imageQuery.sql, /u\.deleted_at IS NULL/);
    console.log("Product image tests passed: upload references are protected and only active product images are public.");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error("Product image tests failed:", error);
  process.exitCode = 1;
});
