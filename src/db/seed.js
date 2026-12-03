const { withTransaction, closePool } = require("../config/database");
const { hashPassword } = require("../utils/password");
const env = require("../config/env");

const categories = [
  ["Business Cards", "business-cards", "Premium cards for networking and brand building", "credit-card", 1],
  ["Flyers", "flyers", "High-impact flyers for promotions and events", "file-text", 2],
  ["Brochures", "brochures", "Folded brochures for detailed product stories", "book-open", 3],
  ["Posters", "posters", "Large format posters for maximum visibility", "image", 4],
  ["Banners", "banners", "Indoor and outdoor banners for every event", "flag", 5],
  ["Stickers", "stickers", "Custom stickers and labels in any shape or size", "sticker", 6],
  ["Apparel", "apparel", "Printed apparel for teams, events and retail", "shirt", 7],
  ["Mugs", "mugs", "Promotional mugs and drinkware", "coffee", 8],
  ["Packaging", "packaging", "Boxes, sleeves and branded packaging", "package", 9],
  ["Stationery", "stationery", "Letterheads, envelopes and office essentials", "pen-tool", 10],
  ["Signage", "signage", "Rigid signs for shops, offices and events", "signpost", 11],
];

const volumeRules = [
  ["100+ volume rate", 100, null, 0.04],
  ["250+ volume rate", 250, null, 0.08],
  ["500+ volume rate", 500, null, 0.12],
  ["1,000+ bulk rate", 1000, null, 0.18],
  ["2,500+ bulk rate", 2500, null, 0.22],
];

const standardTurnaround = [
  ["Standard (5 days)", 1, 0],
  ["Express (3 days)", 1.2, 0],
  ["Rush (24 hours)", 1.5, 0],
];

const products = [
  {
    slug: "premium-business-cards",
    name: "Premium Business Cards",
    category: "business-cards",
    tagline: "Soft-touch finishes that make a first impression stick.",
    description: "350gsm premium stock, full-colour printing and luxurious finishes with protective box packaging.",
    basePrice: 0.18,
    unit: "card",
    minQty: 100,
    from: "#4f46e5",
    to: "#7c3aed",
    icon: "credit-card",
    tags: ["best-seller", "premium", "networking"],
    features: ["Full-colour both sides", "Premium stock", "Free design check", "Protective box packaging"],
    featured: true,
    trending: true,
    metadata: { base_width_mm: 85, base_height_mm: 55, proof_required: true },
    sizes: [["Standard 85 x 55mm", 1, 0], ["Square 65 x 65mm", 1.15, 0], ["Slim 90 x 40mm", 1.1, 0]],
    materials: [["350gsm Silk", 1, 0], ["400gsm Soft Touch", 1, 0.05], ["Recycled Kraft", 1, 0.03]],
    finishes: [["Matte", 1, 0], ["Gloss", 1, 0.02], ["Spot UV", 1, 0.08], ["Foil Stamped", 1, 0.14]],
    turnaround: standardTurnaround,
  },
  {
    slug: "standard-flyers",
    name: "Standard Flyers",
    category: "flyers",
    tagline: "Eye-catching flyers for events, offers and launches.",
    description: "Crisp silk stock with vivid colour reproduction, ideal for promotions and local campaigns.",
    basePrice: 0.12,
    unit: "flyer",
    minQty: 250,
    from: "#0ea5e9",
    to: "#2563eb",
    icon: "file-text",
    tags: ["events", "promotion", "bulk"],
    features: ["Full-colour single side", "Crisp silk stock", "Fast turnaround", "Bulk pricing"],
    featured: true,
    trending: false,
    metadata: { base_width_mm: 148, base_height_mm: 210, proof_required: true },
    sizes: [["A6 (105 x 148mm)", 0.8, 0], ["A5 (148 x 210mm)", 1, 0], ["A4 (210 x 297mm)", 1.6, 0], ["DL (99 x 210mm)", 0.9, 0]],
    materials: [["130gsm Gloss", 1, 0], ["170gsm Silk", 1, 0.02], ["250gsm Premium", 1, 0.05]],
    finishes: [["None", 1, 0], ["Matt Lamination", 1, 0.03], ["Gloss Lamination", 1, 0.03]],
    turnaround: standardTurnaround,
  },
  {
    slug: "tri-fold-brochures",
    name: "Tri-Fold Brochures",
    category: "brochures",
    tagline: "Tell the full story with a professionally folded brochure.",
    description: "Six panels of premium print space with precise folding and rich colour.",
    basePrice: 0.45,
    unit: "brochure",
    minQty: 100,
    from: "#f59e0b",
    to: "#ea580c",
    icon: "book-open",
    tags: ["marketing", "folded", "premium"],
    features: ["Precision folding", "Six print panels", "Premium silk stock", "Full-colour"],
    featured: false,
    trending: true,
    metadata: { base_width_mm: 297, base_height_mm: 210, proof_required: true },
    sizes: [["A4 Tri-Fold", 1, 0], ["A5 Tri-Fold", 0.7, 0], ["A4 Half-Fold", 0.95, 0]],
    materials: [["170gsm Silk", 1, 0], ["250gsm Silk", 1, 0.08], ["300gsm Matt", 1, 0.12]],
    finishes: [["None", 1, 0], ["Matt Lamination", 1, 0.05], ["Spot UV", 1, 0.1]],
    turnaround: standardTurnaround,
  },
  {
    slug: "large-format-posters",
    name: "Large Format Posters",
    category: "posters",
    tagline: "Bold posters that command attention from across the room.",
    description: "High-resolution large format printing on premium poster stock.",
    basePrice: 2.4,
    unit: "poster",
    minQty: 10,
    from: "#db2777",
    to: "#9333ea",
    icon: "image",
    tags: ["large-format", "events", "retail"],
    features: ["High-resolution print", "Vibrant colour", "Indoor and outdoor stock", "Trimmed to size"],
    featured: true,
    trending: false,
    metadata: { base_width_mm: 297, base_height_mm: 420, proof_required: true },
    sizes: [["A3 (297 x 420mm)", 1, 0], ["A2 (420 x 594mm)", 2, 0], ["A1 (594 x 841mm)", 4, 0]],
    materials: [["170gsm Gloss", 1, 0], ["200gsm Matt", 1, 0.15], ["Outdoor PVC", 1, 0.4]],
    finishes: [["None", 1, 0], ["Matt Lamination", 1, 0.2], ["Gloss Lamination", 1, 0.2]],
    turnaround: standardTurnaround,
    orientations: [["Portrait", 1, 0], ["Landscape", 1, 0]],
  },
  {
    slug: "outdoor-banners",
    name: "Outdoor Banners",
    category: "banners",
    tagline: "Weather-resistant banners for events, shopfronts and campaigns.",
    description: "Heavy-duty banner materials with reinforced edges and vivid print.",
    basePrice: 18,
    unit: "banner",
    minQty: 1,
    from: "#059669",
    to: "#0d9488",
    icon: "flag",
    tags: ["outdoor", "events", "large-format"],
    features: ["Weather resistant", "Reinforced edges", "Eyelets included", "Full-colour print"],
    featured: false,
    trending: true,
    metadata: { base_width_mm: 1000, base_height_mm: 2000, proof_required: true },
    sizes: [["1m x 1m", 1, 0], ["2m x 1m", 1.8, 0], ["3m x 1m", 2.6, 0]],
    materials: [["PVC Banner", 1, 0], ["Mesh Banner", 1.15, 0], ["Fabric Banner", 1.3, 0]],
    finishes: [["Standard Hem", 1, 0], ["Eyelets", 1, 0.05], ["Pole Pocket", 1, 0.08]],
    turnaround: standardTurnaround,
    orientations: [["Landscape", 1, 0], ["Portrait", 1, 0]],
  },
  {
    slug: "custom-stickers",
    name: "Custom Stickers",
    category: "stickers",
    tagline: "Durable stickers in any shape, size and finish.",
    description: "Precision-cut vinyl stickers with vibrant colour and strong adhesion.",
    basePrice: 0.05,
    unit: "sticker",
    minQty: 100,
    from: "#16a34a",
    to: "#0284c7",
    icon: "sticker",
    tags: ["labels", "packaging", "custom"],
    features: ["Precision cut", "Durable vinyl", "Indoor and outdoor", "Any shape"],
    featured: true,
    trending: true,
    metadata: { base_width_mm: 50, base_height_mm: 50, proof_required: true },
    sizes: [["50 x 50mm", 1, 0], ["75 x 75mm", 1.5, 0], ["100 x 100mm", 2, 0]],
    materials: [["White Vinyl", 1, 0], ["Clear Vinyl", 1, 0.01], ["Paper", 0.8, 0]],
    finishes: [["Matte", 1, 0], ["Gloss", 1, 0], ["Kiss Cut", 1, 0.02]],
    turnaround: standardTurnaround,
  },
  {
    slug: "custom-printed-apparel",
    name: "Custom Printed Apparel",
    category: "apparel",
    tagline: "Wearable brand experiences for teams and events.",
    description: "Soft, durable garments printed with your artwork.",
    basePrice: 12,
    unit: "item",
    minQty: 1,
    from: "#7c3aed",
    to: "#db2777",
    icon: "shirt",
    tags: ["clothing", "merch", "custom"],
    features: ["Soft cotton blend", "Durable print", "Multiple sizes", "Wash resistant"],
    featured: false,
    trending: false,
    metadata: { base_width_mm: 210, base_height_mm: 297, proof_required: true },
    sizes: [["Small", 1, 0], ["Medium", 1, 0], ["Large", 1, 0], ["XL", 1.05, 0], ["XXL", 1.1, 0]],
    materials: [["100% Cotton", 1, 0], ["Polyester", 1, 0], ["Cotton Blend", 0.95, 0]],
    finishes: [["Front Print", 1, 0], ["Back Print", 1, 0.2], ["Front and Back", 1, 0.35]],
    turnaround: standardTurnaround,
  },
  {
    slug: "branded-mugs",
    name: "Branded Mugs",
    category: "mugs",
    tagline: "Everyday drinkware with your brand in hand.",
    description: "Ceramic and specialty mugs printed with durable artwork.",
    basePrice: 8,
    unit: "mug",
    minQty: 1,
    from: "#0891b2",
    to: "#2563eb",
    icon: "coffee",
    tags: ["drinkware", "merch", "gifts"],
    features: ["Dishwasher safe", "Vibrant print", "Gift ready", "Multiple styles"],
    featured: false,
    trending: false,
    metadata: { base_width_mm: 200, base_height_mm: 90, proof_required: true },
    sizes: [["11oz", 1, 0], ["15oz", 1.2, 0], ["Enamel 12oz", 1.35, 0]],
    materials: [["Ceramic", 1, 0], ["Magic Colour Change", 1.4, 0], ["Enamel", 1.3, 0]],
    finishes: [["Standard Wrap", 1, 0], ["Full Wrap", 1, 0.15]],
    turnaround: standardTurnaround,
  },
  {
    slug: "custom-packaging",
    name: "Custom Packaging",
    category: "packaging",
    tagline: "Unbox a memorable brand experience.",
    description: "Custom printed boxes and sleeves for products and subscriptions.",
    basePrice: 1.2,
    unit: "box",
    minQty: 50,
    from: "#b45309",
    to: "#dc2626",
    icon: "package",
    tags: ["boxes", "ecommerce", "branding"],
    features: ["Custom dimensions", "Full-colour print", "Sturdy construction", "Flat-packed"],
    featured: false,
    trending: true,
    metadata: { base_width_mm: 200, base_height_mm: 150, proof_required: true },
    sizes: [["Small Box", 1, 0], ["Medium Box", 1.4, 0], ["Large Box", 1.9, 0]],
    materials: [["Kraft Board", 1, 0], ["White Board", 1.1, 0], ["Corrugated", 1.3, 0]],
    finishes: [["None", 1, 0], ["Matte Lamination", 1, 0.12], ["Spot UV", 1, 0.2]],
    turnaround: standardTurnaround,
  },
  {
    slug: "business-stationery",
    name: "Business Stationery",
    category: "stationery",
    tagline: "A cohesive identity across every printed touchpoint.",
    description: "Letterheads, envelopes and compliment slips on premium paper.",
    basePrice: 0.35,
    unit: "sheet",
    minQty: 100,
    from: "#475569",
    to: "#0f172a",
    icon: "pen-tool",
    tags: ["office", "branding", "corporate"],
    features: ["Premium paper", "Consistent branding", "Full-colour", "Bulk friendly"],
    featured: false,
    trending: false,
    metadata: { base_width_mm: 210, base_height_mm: 297, proof_required: true },
    sizes: [["A4 Letterhead", 1, 0], ["DL Envelope", 0.6, 0], ["Compliment Slip", 0.5, 0]],
    materials: [["100gsm Bond", 1, 0], ["120gsm Premium", 1, 0.06], ["Recycled", 0.9, 0]],
    finishes: [["None", 1, 0], ["Spot UV", 1, 0.1]],
    turnaround: standardTurnaround,
  },
  {
    slug: "rigid-signage",
    name: "Rigid Signage",
    category: "signage",
    tagline: "Professional signs that make your space unmissable.",
    description: "Rigid indoor and outdoor signs with precise cutting and mounting options.",
    basePrice: 25,
    unit: "sign",
    minQty: 1,
    from: "#1d4ed8",
    to: "#0f766e",
    icon: "signpost",
    tags: ["signs", "retail", "office"],
    features: ["Rigid materials", "Precision cutting", "Indoor and outdoor", "Mounting options"],
    featured: false,
    trending: false,
    metadata: { base_width_mm: 600, base_height_mm: 400, proof_required: true },
    sizes: [["A2 Sign", 1, 0], ["A1 Sign", 1.6, 0], ["Custom 600 x 400mm", 1.2, 0]],
    materials: [["Foam Board", 1, 0], ["Acrylic", 1.4, 0], ["Aluminium", 1.8, 0]],
    finishes: [["Standard", 1, 0], ["Drilled Holes", 1, 0.05], ["Stand-off Mounts", 1, 0.15]],
    turnaround: standardTurnaround,
  },
];

async function seed() {
  await withTransaction(async (client) => {
    const categoryIds = {};

    for (const [name, slug, description, icon, sortOrder] of categories) {
      const result = await client.query(
        `INSERT INTO categories (name, slug, description, icon, sort_order, active)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         ON CONFLICT (slug) DO UPDATE
         SET name = EXCLUDED.name, description = EXCLUDED.description,
             icon = EXCLUDED.icon, sort_order = EXCLUDED.sort_order, active = TRUE
         RETURNING id`,
        [name, slug, description, icon, sortOrder]
      );
      categoryIds[slug] = result.rows[0].id;
    }

    for (const product of products) {
      const result = await client.query(
        `INSERT INTO products (
           slug, name, category_id, tagline, description, base_price, unit, min_qty,
           from_color, to_color, icon, tags, features, featured, trending, active, metadata
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,TRUE,$16)
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name, category_id = EXCLUDED.category_id, tagline = EXCLUDED.tagline,
           description = EXCLUDED.description, base_price = EXCLUDED.base_price, unit = EXCLUDED.unit,
           min_qty = EXCLUDED.min_qty, from_color = EXCLUDED.from_color, to_color = EXCLUDED.to_color,
           icon = EXCLUDED.icon, tags = EXCLUDED.tags, features = EXCLUDED.features,
           featured = EXCLUDED.featured, trending = EXCLUDED.trending, active = TRUE,
           metadata = EXCLUDED.metadata, archived_at = NULL
         RETURNING id`,
        [
          product.slug,
          product.name,
          categoryIds[product.category],
          product.tagline,
          product.description,
          product.basePrice,
          product.unit,
          product.minQty,
          product.from,
          product.to,
          product.icon,
          product.tags,
          product.features,
          product.featured,
          product.trending,
          product.metadata,
        ]
      );

      const productId = result.rows[0].id;
      await client.query("DELETE FROM product_options WHERE product_id = $1", [productId]);
      await client.query("DELETE FROM pricing_rules WHERE product_id = $1", [productId]);

      const optionGroups = [
        ["size", product.sizes],
        ["material", product.materials],
        ["finish", product.finishes],
        ["turnaround", product.turnaround],
        ["orientation", product.orientations || []],
      ];

      for (const [groupType, options] of optionGroups) {
        for (let index = 0; index < options.length; index += 1) {
          const [label, multiplier, priceAdd] = options[index];
          await client.query(
            `INSERT INTO product_options (product_id, group_type, label, multiplier, price_add, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [productId, groupType, label, multiplier, priceAdd, index]
          );
        }
      }

      for (let index = 0; index < volumeRules.length; index += 1) {
        const [name, minQty, maxQty, rate] = volumeRules[index];
        await client.query(
          `INSERT INTO pricing_rules (product_id, name, type, min_qty, max_qty, rate, description, priority)
           VALUES ($1, $2, 'volume', $3, $4, $5, $6, $7)`,
          [productId, name, minQty, maxQty, rate, `Volume discount for ${name}`, index]
        );
      }
    }

    const adminPasswordHash = await hashPassword(env.adminPassword);
    await client.query(
      `INSERT INTO users (email, password_hash, name, role, status, email_verified)
       VALUES ($1, $2, $3, 'admin', 'active', TRUE)
       ON CONFLICT (email) DO UPDATE SET role = 'admin', status = 'active'`,
      [env.adminEmail.toLowerCase(), adminPasswordHash, env.adminName]
    );

    console.log(`Seeded ${categories.length} categories, ${products.length} products and an admin account.`);
  });
}

seed()
  .catch((error) => {
    console.error("Seed failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
