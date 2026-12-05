process.env.NODE_ENV = process.env.NODE_ENV || "test";

const http = require("http");
const assert = require("assert");
const { createCanvas } = require("@napi-rs/canvas");
const { PDFDocument } = require("pdf-lib");
const { PNG } = require("pngjs");

const app = require("../src/app");
const env = require("../src/config/env");
const { buildDesignProductionPdf } = require("../src/services/file-generation.service");
const {
  buildDesignProductionPng,
  validatePrintSpecification,
} = require("../src/services/design-renderer.service");
const { mmToPoints, mmToPixels } = require("../src/utils/measure");
const { createOrderSchema } = require("../src/modules/orders/orders.validation");
const paymentsService = require("../src/modules/payments/payments.service");
const pricingService = require("../src/modules/pricing/pricing.service");
const {
  addOptionsSchema,
  printSpecificationSchema,
} = require("../src/modules/products/products.validation");
const { calculateGST } = require("../src/services/tax.service");
const { registerSchema, refreshTokenSchema } = require("../src/modules/auth/auth.validation");
const { adminOnly } = require("../src/middlewares/role.middleware");
const { STAGES, ALLOWED_TRANSITIONS } = require("../src/services/production-workflow.service");
const { updateJobStatusSchema } = require("../src/modules/production/production.validation");
const { revenueQuerySchema } = require("../src/modules/reports/reports.validation");
const { validateUploadFile } = require("../src/utils/file-signature");
const {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  getCookie,
  setAuthCookies,
  clearAuthCookies,
} = require("../src/utils/auth-cookies");

const codOrder = createOrderSchema.parse({
  items: [{ productSlug: "sample-product", quantity: 1 }],
});
assert.strictEqual(codOrder.paymentMethod, "cod", "Orders should default to COD");
assert.throws(
  () =>
    createOrderSchema.parse({
      items: [{ productSlug: "sample-product", quantity: 1 }],
      paymentMethod: "stripe",
    }),
  "Online payment should not be accepted until enabled"
);
assert.strictEqual(
  pricingService.calculateOptionUnitPrice(100, [
    { multiplier: 2, priceAdd: 5 },
    { multiplier: 1.5, priceAdd: 10 },
  ]),
  345,
  "Option charges should be added before applying option multipliers"
);
assert.doesNotThrow(() =>
  addOptionsSchema.parse({
    groupType: "ink_color",
    options: [{ label: "Black" }],
  })
);
assert.strictEqual(env.currency, "INR", "The backend should default to INR");
assert.strictEqual(env.taxType, "GST", "GST should be the configured tax system");
assert.strictEqual(env.onlinePaymentsEnabled, false, "Online payments should remain disabled");
assert.deepStrictEqual(calculateGST(1000), {
  taxableAmount: 1000,
  gstRate: 0.18,
  gstAmount: 180,
  totalAmount: 1180,
});
assert.throws(() => calculateGST(-1), /non-negative/);
assert.doesNotThrow(() =>
  validatePrintSpecification({
    widthMm: 100,
    heightMm: 50,
    bleedMm: 3,
    safeMarginMm: 4,
    dpi: 300,
    minImageDpi: 300,
    trimShape: "rectangle",
    cropMarks: true,
    adminConfirmed: true,
  })
);
assert.throws(
  () =>
    validatePrintSpecification({
      widthMm: 100,
      heightMm: 50,
      bleedMm: 3,
      safeMarginMm: 4,
      dpi: 300,
      minImageDpi: 300,
      trimShape: "circle",
      cropMarks: false,
      adminConfirmed: true,
    }),
  /equal width and height/,
  "Circular print specifications should require equal physical dimensions"
);
assert.throws(
  () =>
    validatePrintSpecification({
      widthMm: 100,
      heightMm: 50,
      bleedMm: 3,
      safeMarginMm: 25,
      dpi: 300,
      minImageDpi: 300,
      trimShape: "rectangle",
      cropMarks: false,
      adminConfirmed: true,
    }),
  /leaves no printable area/,
  "Safe margins must leave a printable area"
);
assert.throws(
  () =>
    printSpecificationSchema.parse({
      sizeLabel: "test fixture",
      widthMm: 100,
      heightMm: 50,
      bleedMm: 3,
      safeMarginMm: 25,
      dpi: 300,
      minImageDpi: 300,
      trimShape: "rectangle",
      cropMarks: false,
    }),
  /Safe margin must leave a printable area/,
  "The admin API schema must reject impossible safe margins"
);
assert.strictEqual(
  validateUploadFile({
    originalname: "artwork.pdf",
    mimetype: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\n"),
  }).kind,
  "pdf",
  "PDF uploads should pass matching MIME and signature checks"
);
assert.strictEqual(
  validateUploadFile({
    originalname: "artwork.svg",
    mimetype: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>'),
  }).kind,
  "svg",
  "Safe SVG uploads should be accepted"
);
assert.throws(
  () =>
    validateUploadFile({
      originalname: "artwork.png",
      mimetype: "image/jpeg",
      buffer: Buffer.from([0xff, 0xd8, 0xff]),
    }),
  /does not match/,
  "MIME types that do not match the extension should be rejected"
);
assert.throws(
  () =>
    validateUploadFile({
      originalname: "artwork.svg",
      mimetype: "image/svg+xml",
      buffer: Buffer.from('<svg><script>alert(1)</script></svg>'),
    }),
  /does not match its extension/,
  "SVG script content should be rejected"
);
assert.throws(
  () => registerSchema.parse({ name: "Test User", email: "test@example.com", password: "password123" }),
  "Customer registration should require a phone number"
);
assert.doesNotThrow(() =>
  registerSchema.parse({
    name: "Test User",
    email: "test@example.com",
    phone: "+91 98765 43210",
    password: "password123",
  })
);
assert.deepStrictEqual(refreshTokenSchema.parse({}), {}, "Refresh token should be accepted from an HttpOnly cookie");
const denied = [];
adminOnly({ user: { role: "customer" } }, {}, (error) => denied.push(error));
assert.match(denied[0].message, /permission/);
const staffDenied = [];
adminOnly({ user: { role: "staff" } }, {}, (error) => staffDenied.push(error));
assert.match(staffDenied[0].message, /permission/);
let adminAllowed = false;
adminOnly({ user: { role: "admin" } }, {}, (error) => {
  assert.ifError(error);
  adminAllowed = true;
});
assert.strictEqual(adminAllowed, true, "Administrators should pass the admin-only middleware");
assert.deepStrictEqual(
  STAGES.slice(-8),
  [
    "awaiting_review",
    "awaiting_proof_approval",
    "ready_for_production",
    "in_production",
    "quality_check",
    "ready_for_dispatch",
    "dispatched",
    "completed",
  ],
  "The production workflow should include the admin pipeline stages"
);
assert.ok(ALLOWED_TRANSITIONS.dispatched.includes("completed"));
assert.ok(!ALLOWED_TRANSITIONS.ready_for_production.includes("dispatched"));
assert.doesNotThrow(() => updateJobStatusSchema.parse({ stage: "quality_check", note: "QC started" }));
assert.throws(
  () => updateJobStatusSchema.parse({ stage: "quality_check", status: "on_hold" }),
  "A stage transition and job status change must be separate actions"
);
assert.strictEqual(
  revenueQuerySchema.parse({ groupBy: "week" }).groupBy,
  "week",
  "Reports should accept supported sales intervals"
);
assert.throws(
  () => revenueQuerySchema.parse({ groupBy: "quarter" }),
  "Reports should reject unsupported sales intervals"
);

const setCookies = [];
const clearedCookies = [];
const fakeResponse = {
  cookie: (...args) => setCookies.push(args),
  clearCookie: (...args) => clearedCookies.push(args),
};
setAuthCookies(fakeResponse, { accessToken: "access-secret", refreshToken: "refresh-secret" });
assert.deepStrictEqual(
  setCookies.map(([name]) => name),
  [ACCESS_COOKIE, REFRESH_COOKIE]
);
assert.strictEqual(setCookies[0][2].httpOnly, true);
assert.strictEqual(setCookies[0][2].sameSite, "lax");
assert.strictEqual(setCookies[0][2].secure, false);
assert.strictEqual(
  getCookie({ headers: { cookie: `${ACCESS_COOKIE}=cookie-access; ${REFRESH_COOKIE}=cookie-refresh` } }, REFRESH_COOKIE),
  "cookie-refresh"
);
clearAuthCookies(fakeResponse);
assert.deepStrictEqual(
  clearedCookies.map(([name]) => name),
  [ACCESS_COOKIE, REFRESH_COOKIE]
);
env.onlinePaymentsEnabled = false;

function request(server, path) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.setTimeout(5000, () => req.destroy(new Error(`Request timed out: ${path}`)));
  });
}

async function main() {
  assert.strictEqual(typeof app, "function", "Express app should be a function");
  await assert.rejects(
    () => paymentsService.createCheckout("unused", "unused", "customer"),
    /Online payments are disabled/
  );

  const specification = {
    widthMm: 100,
    heightMm: 50,
    bleedMm: 3,
    safeMarginMm: 4,
    dpi: 300,
    minImageDpi: 300,
    trimShape: "rectangle",
    cropMarks: true,
    adminConfirmed: true,
  };
  const printableArea = {
    widthMm: 100,
    heightMm: 50,
    bleedMm: 3,
    safeMarginMm: 4,
    pixelsPerMm: 2,
    trimShape: "rect",
    approximate: false,
  };
  const canvasJson = {
    background: "#ffffff",
    objects: [
      {
        type: "textbox",
        left: 20,
        top: 20,
        width: 60,
        height: 24,
        originX: "left",
        originY: "top",
        text: "Production test",
        fontFamily: "Arial",
        fontSize: 12,
        fill: "#111827",
      },
    ],
  };
  const png = await buildDesignProductionPng({
    canvasJson,
    printableArea,
    specification,
    assets: new Map(),
  });
  const pngInfo = PNG.sync.read(png.buffer);
  assert.strictEqual(pngInfo.width, mmToPixels(106, 300), "PNG must include exact bleed dimensions at configured DPI");
  assert.strictEqual(pngInfo.height, mmToPixels(56, 300));
  const pHYs = png.buffer.indexOf("pHYs");
  assert.notStrictEqual(pHYs, -1, "PNG must include physical resolution metadata");
  assert.strictEqual(png.buffer.readUInt32BE(pHYs + 4), Math.round(300 / 0.0254));

  const safeMarginPng = await buildDesignProductionPng({
    canvasJson: {
      ...canvasJson,
      objects: [{ ...canvasJson.objects[0], left: 0 }],
    },
    printableArea,
    specification,
    assets: new Map(),
  });
  assert.ok(
    safeMarginPng.warnings.some((warning) => warning.includes("safe margin")),
    "Text outside the admin-confirmed safe margin must be flagged"
  );
  const edgeShapePng = await buildDesignProductionPng({
    canvasJson: {
      objects: [{ type: "rect", left: 0, top: 20, width: 10, height: 10 }],
    },
    printableArea,
    specification,
    assets: new Map(),
  });
  assert.ok(
    edgeShapePng.warnings.some((warning) => warning.includes("safe margin")),
    "Non-text artwork outside the admin-confirmed safe margin must also be flagged"
  );

  const lowResolutionImage = createCanvas(2, 2).toBuffer("image/png");
  const imageId = "00000000-0000-4000-8000-000000000001";
  const lowResolutionPng = await buildDesignProductionPng({
    canvasJson: {
      objects: [{
        type: "image",
        left: 20,
        top: 20,
        width: 20,
        height: 20,
        assetUploadId: imageId,
      }],
    },
    printableArea,
    specification,
    assets: new Map([[imageId, { buffer: lowResolutionImage, mimeType: "image/png" }]]),
  });
  assert.ok(
    lowResolutionPng.imageResolutions[0].effectiveDpi < specification.minImageDpi,
    "Low-resolution source artwork must fail the configured minimum DPI"
  );
  assert.ok(
    lowResolutionPng.warnings.some((warning) => warning.includes("DPI is required")),
    "Low-resolution artwork must be flagged in the renderer warnings"
  );

  const resolutionSufficientImage = createCanvas(240, 240).toBuffer("image/png");
  const resolutionSufficientPng = await buildDesignProductionPng({
    canvasJson: {
      objects: [{
        type: "image",
        left: 20,
        top: 20,
        width: 20,
        height: 20,
        assetUploadId: imageId,
      }],
    },
    printableArea,
    specification,
    assets: new Map([[imageId, { buffer: resolutionSufficientImage, mimeType: "image/png" }]]),
  });
  assert.ok(
    resolutionSufficientPng.imageResolutions[0].effectiveDpi >= specification.minImageDpi,
    "Sufficient source resolution must pass the configured minimum DPI"
  );

  const pdfBuffer = await buildDesignProductionPdf({
    pngBuffer: png.buffer,
    specification: png.specification,
    title: "Production test",
  });
  const pdf = await PDFDocument.load(pdfBuffer);
  const pdfPage = pdf.getPages()[0];
  const trimBox = pdfPage.getTrimBox();
  const bleedBox = pdfPage.getBleedBox();
  const artBox = pdfPage.getArtBox();
  const mediaBox = pdfPage.getMediaBox();
  assert.ok(Math.abs(trimBox.width - mmToPoints(specification.widthMm)) < 0.1, "PDF trim box must use the confirmed physical width");
  assert.ok(Math.abs(trimBox.height - mmToPoints(specification.heightMm)) < 0.1);
  assert.ok(Math.abs(bleedBox.width - mmToPoints(specification.widthMm + specification.bleedMm * 2)) < 0.1);
  assert.ok(Math.abs(bleedBox.height - mmToPoints(specification.heightMm + specification.bleedMm * 2)) < 0.1);
  assert.ok(Math.abs(artBox.width - trimBox.width) < 0.1);
  assert.ok(Math.abs(artBox.height - trimBox.height) < 0.1);
  assert.ok(
    Math.abs(mediaBox.width - mmToPoints(specification.widthMm + specification.bleedMm * 2 + 10)) < 0.1,
    "PDF media box must include configured bleed and the crop-mark margin"
  );
  assert.match(pdf.getSubject(), /Trim 100 x 50 mm; bleed 3 mm; resolution 300 DPI/);
  assert.match(pdf.getKeywords(), /minimum-image-dpi:300/);

  await assert.rejects(
    () =>
      buildDesignProductionPng({
        canvasJson: {
          objects: [
            {
              type: "image",
              left: 20,
              top: 20,
              width: 20,
              height: 20,
              assetUploadId: "00000000-0000-4000-8000-000000000001",
            },
          ],
        },
        printableArea,
        specification,
        assets: new Map(),
      }),
    /image asset is missing/
  );
  await assert.rejects(
    () =>
      buildDesignProductionPng({
        canvasJson: {
          objects: [{ type: "rect", left: -20, top: 0, width: 10, height: 10 }],
        },
        printableArea,
        specification,
        assets: new Map(),
      }),
    /extends outside the printable canvas/
  );
  await assert.rejects(
    () =>
      buildDesignProductionPng({
        canvasJson,
        printableArea,
        specification: { ...specification, adminConfirmed: false },
        assets: new Map(),
      }),
    /require admin confirmation/
  );
  await assert.rejects(
    () =>
      buildDesignProductionPng({
        canvasJson,
        printableArea: { ...printableArea, bleedMm: 2 },
        specification,
        assets: new Map(),
      }),
    /bleed does not match/,
    "Saved artwork bleed must match the admin-confirmed specification"
  );
  await assert.rejects(
    () =>
      buildDesignProductionPng({
        canvasJson,
        printableArea: { ...printableArea, widthMm: 90 },
        specification,
        assets: new Map(),
      }),
    /different aspect ratio/,
    "Artwork dimensions with an incompatible aspect ratio must be rejected"
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const health = await request(server, "/health");
    assert.strictEqual(health.status, 200, "GET /health should return 200");
    const healthBody = JSON.parse(health.body);
    assert.strictEqual(healthBody.success, true, "Health check should report success");

    const apiHealth = await request(server, "/api/v1/health");
    assert.strictEqual(apiHealth.status, 200, "GET /api/v1/health should return 200");

    const missing = await request(server, "/api/v1/does-not-exist");
    assert.strictEqual(missing.status, 404, "Unknown routes should return 404");
    const missingBody = JSON.parse(missing.body);
    assert.strictEqual(missingBody.success, false, "Unknown routes should return success=false");

    const protectedRoute = await request(server, "/api/v1/orders");
    assert.strictEqual(protectedRoute.status, 401, "Protected routes should require authentication");
    const protectedOrderStatus = await request(
      server,
      "/api/v1/orders/00000000-0000-4000-8000-000000000001/status"
    );
    assert.strictEqual(protectedOrderStatus.status, 401, "Order history should require authentication");
    const protectedArtworkReviewHistory = await request(
      server,
      "/api/v1/uploads/00000000-0000-4000-8000-000000000001/review-history"
    );
    assert.strictEqual(
      protectedArtworkReviewHistory.status,
      401,
      "Artwork review history should require authentication"
    );
    const protectedAdminRoute = await request(server, "/api/v1/admin/dashboard");
    assert.strictEqual(protectedAdminRoute.status, 401, "Admin routes should require authentication");
    const protectedCategoryManagement = await request(server, "/api/v1/admin/categories");
    assert.strictEqual(
      protectedCategoryManagement.status,
      401,
      "Admin category management should require authentication"
    );
    const protectedReportsRoute = await request(server, "/api/v1/admin/reports/overview");
    assert.strictEqual(protectedReportsRoute.status, 401, "Reports should require administrator authentication");
    const protectedAdminProofs = await request(server, "/api/v1/proofs/admin");
    assert.strictEqual(
      protectedAdminProofs.status,
      401,
      "The admin proof queue should require authentication"
    );
    const protectedProductionQueue = await request(server, "/api/v1/admin/production/jobs");
    assert.strictEqual(
      protectedProductionQueue.status,
      401,
      "Production job access should require authentication"
    );
    const protectedVariableData = await request(server, "/api/v1/variable-data");
    assert.strictEqual(
      protectedVariableData.status,
      401,
      "Variable-data jobs should require authentication"
    );
    const protectedProductionFiles = await request(
      server,
      "/api/v1/production-files/order/00000000-0000-4000-8000-000000000001"
    );
    assert.strictEqual(
      protectedProductionFiles.status,
      401,
      "Production file listing should require authentication"
    );
    const protectedProductionDownload = await request(
      server,
      "/api/v1/production-files/00000000-0000-4000-8000-000000000001/download"
    );
    assert.strictEqual(
      protectedProductionDownload.status,
      401,
      "Production file downloads should require authentication"
    );

    console.log("Smoke test passed: health, routing, 404 and auth guard all behave correctly.");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Smoke test failed:", error.message);
    process.exit(1);
  });
