process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "templates-test-only-secret";

require("dotenv").config = () => ({});

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const { signAccessToken } = require("../src/utils/jwt");

const adminId = "00000000-0000-4000-8000-000000000001";
const customerId = "00000000-0000-4000-8000-000000000002";
const productId = "00000000-0000-4000-8000-000000000003";
const inactiveProductId = "00000000-0000-4000-8000-000000000004";
const templateId = "00000000-0000-4000-8000-000000000005";
const existingDesignId = "00000000-0000-4000-8000-000000000006";

const users = {
  [adminId]: {
    id: adminId,
    email: "admin@example.test",
    name: "Template Admin",
    role: "admin",
    status: "active",
  },
  [customerId]: {
    id: customerId,
    email: "customer@example.test",
    name: "Template Customer",
    role: "customer",
    status: "active",
  },
};

const products = {
  [productId]: {
    id: productId,
    name: "Race Number",
    slug: "race-number",
    active: true,
    category_active: true,
    archived_at: null,
  },
  [inactiveProductId]: {
    id: inactiveProductId,
    name: "Archived Product",
    slug: "archived-product",
    active: false,
    category_active: true,
    archived_at: null,
  },
};

const templates = [];
const designs = [
  {
    id: existingDesignId,
    user_id: customerId,
    product_id: productId,
    name: "Existing customer design",
    canvas_json: { objects: [{ type: "textbox", text: "Existing" }] },
    canvas_width: 720,
    canvas_height: 480,
    printable_area: { sizeLabel: "Standard" },
    assets: [],
    template_id: null,
    status: "draft",
  },
];

function adminTemplateRow(template) {
  const product = products[template.product_id];
  return {
    ...template,
    product_name: product.name,
    product_slug: product.slug,
    uses: designs.filter((design) => design.template_id === template.id).length,
  };
}

database.query = async (sql, values = []) => {
  if (/FROM users WHERE id = \$1/.test(sql)) {
    return { rows: users[values[0]] ? [{ ...users[values[0]] }] : [] };
  }
  if (sql.includes("FROM products p") && sql.includes("JOIN categories c")) {
    const product = products[values[0]];
    return {
      rows:
        product?.active && product.archived_at === null && product.category_active
          ? [{ id: product.id }]
          : [],
    };
  }
  if (sql.includes("INSERT INTO design_templates")) {
    const template = {
      id: templateId,
      name: values[0],
      product_id: values[1],
      status: values[2],
      canvas_json: JSON.parse(values[3]),
      canvas_width: values[4],
      canvas_height: values[5],
      printable_area: JSON.parse(values[6]),
      created_by: values[7],
      updated_at: new Date().toISOString(),
    };
    templates.push(template);
    return { rows: [{ id: template.id }] };
  }
  if (sql.includes("SELECT product_id FROM design_templates")) {
    const template = templates.find((item) => item.id === values[0]);
    return { rows: template ? [{ product_id: template.product_id }] : [] };
  }
  if (sql.includes("UPDATE design_templates")) {
    const template = templates.find((item) => item.id === values[values.length - 1]);
    if (!template) return { rows: [] };
    const fields = [...sql.matchAll(/([a-z_]+) = \$(\d+)/g)];
    for (const [, column, position] of fields) {
      if (column === "updated_at") continue;
      const value = values[Number(position) - 1];
      if (column === "canvas_json" || column === "printable_area") {
        template[column] = JSON.parse(value);
      } else {
        template[column] = value;
      }
    }
    template.updated_at = new Date().toISOString();
    return { rows: [{ id: template.id }] };
  }
  if (sql.startsWith("DELETE FROM design_templates")) {
    const index = templates.findIndex((item) => item.id === values[0]);
    if (index < 0) return { rows: [] };
    const [removed] = templates.splice(index, 1);
    for (const design of designs) {
      if (design.template_id === removed.id) design.template_id = null;
    }
    return { rows: [{ id: removed.id }] };
  }
  if (sql.includes("INSERT INTO designs")) {
    const template = templates.find((item) => item.id === values[2]);
    const product = template && products[template.product_id];
    if (
      !template ||
      template.status !== "published" ||
      !product?.active ||
      product.archived_at !== null ||
      !product.category_active
    ) {
      return { rows: [] };
    }
    const design = {
      id: `00000000-0000-4000-8000-${String(designs.length + 10).padStart(12, "0")}`,
      user_id: values[0],
      product_id: template.product_id,
      name: values[1] || template.name,
      canvas_json: template.canvas_json,
      canvas_width: template.canvas_width,
      canvas_height: template.canvas_height,
      printable_area: template.printable_area,
      assets: [],
      version: 1,
      status: "draft",
      thumbnail_url: null,
      template_id: template.id,
    };
    designs.push(design);
    return { rows: [design] };
  }
  if (sql.includes("SELECT t.*, p.name AS product_name")) {
    let rows = templates.map(adminTemplateRow);
    if (sql.includes("WHERE t.id = $1")) {
      rows = rows.filter((template) => template.id === values[0]);
    } else {
      for (const value of values) {
        if (typeof value !== "string") continue;
        if (value.startsWith("%") && value.endsWith("%")) {
          const term = value.slice(1, -1).toLowerCase();
          rows = rows.filter(
            (template) =>
              template.name.toLowerCase().includes(term) ||
              template.product_name.toLowerCase().includes(term)
          );
        } else if (value === "draft" || value === "published") {
          rows = rows.filter((template) => template.status === value);
        } else if (products[value]) {
          rows = rows.filter((template) => template.product_id === value);
        }
      }
    }
    return { rows };
  }
  if (sql.includes("SELECT t.id, t.name, t.product_id")) {
    const product = products[values[0]];
    const rows = templates
      .filter(
        (template) =>
          template.product_id === values[0] &&
          template.status === "published" &&
          product?.active &&
          product.archived_at === null &&
          product.category_active
      )
      .map((template) => ({
        id: template.id,
        name: template.name,
        product_id: template.product_id,
        product_name: product.name,
        product_slug: product.slug,
        updated_at: template.updated_at,
      }));
    return { rows };
  }
  if (sql.includes("INSERT INTO audit_logs")) return { rows: [] };
  throw new Error(`Unexpected database query in template test: ${sql}`);
};

async function main() {
  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const adminToken = signAccessToken(users[adminId]);
  const customerToken = signAccessToken(users[customerId]);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  const request = (path, token, method = "GET", body) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  try {
    assert.equal((await request("/admin/templates")).status, 401);
    assert.equal((await request("/admin/templates", customerToken)).status, 403);
    assert.equal((await request("/templates?productId=" + productId, adminToken)).status, 403);

    const createdResponse = await request("/admin/templates", adminToken, "POST", {
      name: "Race Starter",
      productId,
      canvasJson: { objects: [{ type: "textbox", text: "RACE" }] },
      canvasWidth: 720,
      canvasHeight: 480,
      printableArea: { sizeLabel: "Standard" },
    });
    assert.equal(createdResponse.status, 201);
    const createdTemplate = (await createdResponse.json()).data;
    assert.equal(createdTemplate.productId, productId);
    assert.equal(createdTemplate.status, "draft");

    const imageTemplateResponse = await request("/admin/templates", adminToken, "POST", {
      name: "Private image",
      productId,
      canvasJson: { objects: [{ type: "image", assetUploadId: "private-upload" }] },
    });
    assert.equal(imageTemplateResponse.status, 422);

    const nestedImageTemplateResponse = await request("/admin/templates", adminToken, "POST", {
      name: "Nested private image",
      productId,
      canvasJson: {
        objects: [{
          type: "group",
          objects: [{ type: "image", src: "dh-upload:private-upload" }],
        }],
      },
    });
    assert.equal(nestedImageTemplateResponse.status, 422);

    const inactiveProductResponse = await request("/admin/templates", adminToken, "POST", {
      name: "Inactive product",
      productId: inactiveProductId,
      canvasJson: { objects: [] },
    });
    assert.equal(inactiveProductResponse.status, 422);

    assert.equal(
      (await request(`/templates?productId=${productId}`, customerToken)).status,
      200
    );
    assert.equal(
      (await request(`/templates/${templateId}/designs`, customerToken, "POST", {})).status,
      404,
      "Draft templates must not be used by customers"
    );

    const publishResponse = await request(
      `/admin/templates/${templateId}`,
      adminToken,
      "PATCH",
      { status: "published" }
    );
    assert.equal(publishResponse.status, 200);
    const customerTemplatesResponse = await request(
      `/templates?productId=${productId}`,
      customerToken
    );
    assert.deepEqual(
      (await customerTemplatesResponse.json()).data.map((template) => template.id),
      [templateId]
    );
    assert.deepEqual(
      (await (await request(`/templates?productId=${inactiveProductId}`, customerToken)).json()).data,
      []
    );

    const beforeClone = { ...designs[0], canvas_json: structuredClone(designs[0].canvas_json) };
    const cloneResponse = await request(
      `/templates/${templateId}/designs`,
      customerToken,
      "POST",
      { name: "My race artwork" }
    );
    assert.equal(cloneResponse.status, 201);
    const clone = (await cloneResponse.json()).data;
    assert.notEqual(clone.id, existingDesignId);
    assert.equal(clone.userId, customerId);
    assert.equal(clone.productId, productId);
    assert.equal(clone.templateId, templateId);
    assert.equal(clone.name, "My race artwork");
    assert.deepEqual(designs[0], beforeClone, "Existing customer design must remain unchanged");

    const updateResponse = await request(
      `/admin/templates/${templateId}`,
      adminToken,
      "PATCH",
      { name: "Race Starter v2", canvasJson: { objects: [{ type: "textbox", text: "GO" }] } }
    );
    assert.equal(updateResponse.status, 200);
    assert.equal((await updateResponse.json()).data.name, "Race Starter v2");

    const deleteResponse = await request(
      `/admin/templates/${templateId}`,
      adminToken,
      "DELETE"
    );
    assert.equal(deleteResponse.status, 200);
    assert.equal(designs[1].template_id, null);
    assert.equal(designs[1].product_id, productId, "Deleting a template must preserve the design product");
    assert.equal((await request("/admin/templates", customerToken)).status, 403);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  console.log(
    "Template API tests passed: role separation, product compatibility, publication, safe artwork, customer-owned cloning, and existing-design preservation."
  );
}

main().catch((error) => {
  console.error("Template API tests failed:", error);
  process.exitCode = 1;
});
