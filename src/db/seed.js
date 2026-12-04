const { withTransaction, closePool } = require("../config/database");
const { hashPassword } = require("../utils/password");
const env = require("../config/env");

const categories = [
  ["Labels & Stickers", "labels-stickers", "Custom labels and stickers for products, packaging and events", "sticker", 1],
  ["Race & Event Numbers", "race-event-numbers", "Race bibs and cycling numbers for events", "flag", 2],
  ["MTB Boards", "mtb-boards", "Custom number boards for mountain bikes", "signpost", 3],
  ["Stamps", "stamps", "Self-inking and traditional rubber stamps", "file-text", 4],
  ["Trophies", "trophies", "Custom trophies and medals for events and recognition", "package", 5],
  ["Laser-Cut Work", "laser-cut-work", "Custom laser-cut acrylic and wood products", "image", 6],
];

const quantityDiscounts = [
  ["50-99 quantity discount", 50, 99, 0.05],
  ["100-249 quantity discount", 100, 249, 0.1],
  ["250-499 quantity discount", 250, 499, 0.15],
  ["500+ quantity discount", 500, null, 0.2],
];

const turnaroundOptions = [
  { label: "Standard (5 days)", multiplier: 1, priceAdd: 0 },
  { label: "Express (3 days)", multiplier: 1, priceAdd: 0 },
];

const options = (labels) =>
  labels.map((label) => ({ label, multiplier: 1, priceAdd: 0 }));

const products = [
  {
    slug: "custom-labels",
    name: "Custom Labels",
    category: "labels-stickers",
    tagline: "Custom labels for products, packaging and promotions.",
    description: "Choose a material, size, shape, finish and adhesive for your custom labels.",
    basePrice: 2,
    unit: "piece",
    icon: "sticker",
    from: "#f59e0b",
    to: "#ea580c",
    tags: ["labels", "custom", "packaging"],
    features: ["Multiple materials", "Custom shapes", "Permanent or removable adhesive"],
    configurationFields: ["material", "size", "shape", "finish", "adhesive"],
    optionGroups: {
      material: options(["Paper", "White Vinyl", "Clear Vinyl"]),
      size: options(["Small (30 x 20 mm)", "Standard (50 x 25 mm)", "Large (100 x 50 mm)"]),
      shape: options(["Rectangle", "Circle", "Custom shape"]),
      finish: options(["Matte", "Gloss"]),
      adhesive: options(["Permanent", "Removable"]),
    },
  },
  {
    slug: "die-cut-stickers",
    name: "Die-Cut Stickers",
    category: "labels-stickers",
    tagline: "Custom-shaped stickers cut to your artwork.",
    description: "Select a sticker size, material and finish for your die-cut design.",
    basePrice: 3,
    unit: "piece",
    icon: "sticker",
    from: "#16a34a",
    to: "#0284c7",
    tags: ["stickers", "die-cut", "custom"],
    features: ["Custom die-cut shape", "Durable materials", "Matte or gloss finish"],
    configurationFields: ["material", "size", "finish"],
    optionGroups: {
      material: options(["White Vinyl", "Clear Vinyl", "Paper"]),
      size: options(["50 x 50 mm", "75 x 75 mm", "100 x 100 mm"]),
      finish: options(["Matte", "Gloss"]),
    },
  },
  {
    slug: "sheet-stickers",
    name: "Sheet Stickers",
    category: "labels-stickers",
    tagline: "Multiple stickers arranged on convenient sheets.",
    description: "Choose a sheet size, sticker material and finish.",
    basePrice: 40,
    unit: "sheet",
    icon: "sticker",
    from: "#0d9488",
    to: "#2563eb",
    tags: ["stickers", "sheets", "labels"],
    features: ["Several stickers per sheet", "Multiple sheet sizes", "Custom artwork"],
    configurationFields: ["material", "size", "finish"],
    optionGroups: {
      material: options(["Paper", "White Vinyl", "Clear Vinyl"]),
      size: options(["A5 sheet", "A4 sheet", "A3 sheet"]),
      finish: options(["Matte", "Gloss"]),
    },
  },
  {
    slug: "running-bib-numbers",
    name: "Running Bib Numbers",
    category: "race-event-numbers",
    tagline: "Printed race bibs for running events.",
    description: "Configure bib size, material and participant numbering.",
    basePrice: 25,
    unit: "piece",
    icon: "flag",
    from: "#ef4444",
    to: "#f97316",
    tags: ["race", "running", "event"],
    features: ["Custom event artwork", "Sequential or personalized numbers", "Variable-data ready"],
    configurationFields: ["size", "material", "numbering"],
    optionGroups: {
      size: options(["Standard (200 x 150 mm)", "Large (240 x 180 mm)"]),
      material: options(["Tear-resistant paper", "Tyvek"]),
      numbering: options(["No numbering", "Sequential numbering", "Personalized numbers"]),
    },
  },
  {
    slug: "cycling-race-numbers",
    name: "Cycling Race Numbers",
    category: "race-event-numbers",
    tagline: "Durable race numbers for cycling events.",
    description: "Choose a number size, material and mounting-hole configuration.",
    basePrice: 35,
    unit: "piece",
    icon: "flag",
    from: "#0ea5e9",
    to: "#4f46e5",
    tags: ["cycling", "race", "event"],
    features: ["Weather-resistant options", "Number personalization", "Mounting-hole choices"],
    configurationFields: ["size", "material", "mounting"],
    optionGroups: {
      size: options(["Small (180 x 150 mm)", "Standard (200 x 180 mm)", "Large (240 x 200 mm)"]),
      material: options(["Waterproof paper", "Flexible plastic"]),
      mounting: options(["No holes", "2 mounting holes", "4 mounting holes"]),
    },
  },
  {
    slug: "custom-mtb-number-boards",
    name: "Custom MTB Number Boards",
    category: "mtb-boards",
    tagline: "Custom number boards for mountain bikes.",
    description: "Choose a board size, material and printed design.",
    basePrice: 199,
    unit: "board",
    icon: "signpost",
    from: "#059669",
    to: "#0d9488",
    tags: ["mtb", "cycling", "number-board"],
    features: ["Custom number-board artwork", "Multiple board materials", "Finish options"],
    configurationFields: ["size", "material", "finish", "design"],
    optionGroups: {
      size: options(["Junior", "Standard", "Large"]),
      material: options(["Flexible plastic", "Rigid plastic"]),
      finish: options(["Matte", "Gloss"]),
      design: options(["Customer artwork", "Event template"]),
    },
  },
  {
    slug: "self-inking-stamps",
    name: "Self-Inking Stamps",
    category: "stamps",
    tagline: "Convenient self-inking stamps for everyday use.",
    description: "Choose a stamp size and ink colour.",
    basePrice: 249,
    unit: "stamp",
    icon: "file-text",
    from: "#7c3aed",
    to: "#2563eb",
    tags: ["stamp", "self-inking", "business"],
    features: ["Built-in ink pad", "Custom text or logo", "Multiple ink colours"],
    configurationFields: ["size", "ink_color"],
    optionGroups: {
      size: options(["Small (14 x 38 mm)", "Medium (18 x 47 mm)", "Large (25 x 60 mm)"]),
      ink_color: options(["Black", "Blue", "Red", "Green"]),
    },
  },
  {
    slug: "rubber-stamps",
    name: "Rubber Stamps",
    category: "stamps",
    tagline: "Traditional rubber stamps for custom impressions.",
    description: "Select a stamp size and handle style.",
    basePrice: 149,
    unit: "stamp",
    icon: "file-text",
    from: "#a855f7",
    to: "#ec4899",
    tags: ["stamp", "rubber", "custom"],
    features: ["Custom text or artwork", "Traditional stamp pad use", "Handle options"],
    configurationFields: ["size", "handle_type"],
    optionGroups: {
      size: options(["Small (20 x 20 mm)", "Medium (40 x 20 mm)", "Large (60 x 30 mm)"]),
      handle_type: options(["Wooden handle", "Plastic handle", "Self-inking base"]),
    },
  },
  {
    slug: "custom-trophies",
    name: "Custom Trophies",
    category: "trophies",
    tagline: "Personalized trophies for teams and events.",
    description: "Choose a trophy material, height and engraving option.",
    basePrice: 399,
    unit: "trophy",
    icon: "package",
    from: "#f59e0b",
    to: "#b45309",
    tags: ["trophy", "award", "engraving"],
    features: ["Multiple materials", "Several heights", "Personalized engraving"],
    configurationFields: ["material", "size", "engraving"],
    optionGroups: {
      material: options(["Acrylic", "Metal", "Wood"]),
      size: options(["150 mm", "200 mm", "250 mm"]),
      engraving: options(["No engraving", "Name engraving", "Custom message"]),
    },
  },
  {
    slug: "medals",
    name: "Medals",
    category: "trophies",
    tagline: "Custom medals for races, tournaments and recognition.",
    description: "Choose a medal material, size and ribbon.",
    basePrice: 99,
    unit: "medal",
    icon: "package",
    from: "#eab308",
    to: "#ea580c",
    tags: ["medal", "award", "event"],
    features: ["Custom event design", "Ribbon options", "Multiple sizes"],
    configurationFields: ["material", "size", "ribbon"],
    optionGroups: {
      material: options(["Metal alloy", "Acrylic"]),
      size: options(["40 mm", "50 mm", "60 mm"]),
      ribbon: options(["Blue", "Red", "Green", "Custom colour"]),
    },
  },
  {
    slug: "custom-laser-cut-acrylic",
    name: "Custom Laser-Cut Acrylic",
    category: "laser-cut-work",
    tagline: "Precision-cut acrylic work for custom projects.",
    description: "Select acrylic material, thickness, dimensions and finish.",
    basePrice: 250,
    unit: "item",
    icon: "image",
    from: "#06b6d4",
    to: "#2563eb",
    tags: ["laser-cut", "acrylic", "custom"],
    features: ["Multiple acrylic colours", "Thickness options", "Custom dimensions"],
    configurationFields: ["material", "thickness", "size", "finish"],
    optionGroups: {
      material: options(["Clear acrylic", "Black acrylic", "White acrylic"]),
      thickness: options(["3 mm", "5 mm", "8 mm"]),
      size: options(["Small", "Medium", "Large"]),
      finish: options(["Polished edge", "Standard edge"]),
    },
  },
  {
    slug: "custom-laser-cut-wood",
    name: "Custom Laser-Cut Wood",
    category: "laser-cut-work",
    tagline: "Custom laser-cut work in natural wood materials.",
    description: "Choose a wood type, thickness and project size.",
    basePrice: 200,
    unit: "item",
    icon: "image",
    from: "#b45309",
    to: "#d97706",
    tags: ["laser-cut", "wood", "custom"],
    features: ["Several wood types", "Thickness options", "Custom dimensions"],
    configurationFields: ["wood_type", "thickness", "size", "finish"],
    optionGroups: {
      wood_type: options(["Birch plywood", "MDF", "Natural wood"]),
      thickness: options(["3 mm", "5 mm", "6 mm"]),
      size: options(["Small", "Medium", "Large"]),
      finish: options(["Natural", "Sanded"]),
    },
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
             icon = EXCLUDED.icon, sort_order = EXCLUDED.sort_order
         RETURNING id`,
        [name, slug, description, icon, sortOrder]
      );
      categoryIds[slug] = result.rows[0].id;
    }

    for (const product of products) {
      const result = await client.query(
        `INSERT INTO products (
           slug, name, category_id, tagline, description, base_price, unit, min_qty,
           from_color, to_color, icon, tags, features, active, metadata
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$9,$10,$11,$12,TRUE,$13)
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name, category_id = EXCLUDED.category_id,
           tagline = EXCLUDED.tagline, description = EXCLUDED.description,
           unit = EXCLUDED.unit, from_color = EXCLUDED.from_color, to_color = EXCLUDED.to_color,
           icon = EXCLUDED.icon, tags = EXCLUDED.tags, features = EXCLUDED.features,
           metadata = EXCLUDED.metadata
         RETURNING id`,
        [
          product.slug,
          product.name,
          categoryIds[product.category],
          product.tagline,
          product.description,
          product.basePrice,
          product.unit,
          product.from,
          product.to,
          product.icon,
          product.tags,
          product.features,
          { proof_required: true, configuration_fields: product.configurationFields },
        ]
      );

      const productId = result.rows[0].id;
      const optionGroups = {
        ...product.optionGroups,
        turnaround: turnaroundOptions,
      };
      for (const [groupType, items] of Object.entries(optionGroups)) {
        for (let index = 0; index < items.length; index += 1) {
          const item = items[index];
          await client.query(
            `INSERT INTO product_options (product_id, group_type, label, multiplier, price_add, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (product_id, group_type, label) DO NOTHING`,
            [productId, groupType, item.label, item.multiplier, item.priceAdd, index]
          );
        }
      }

      for (let index = 0; index < quantityDiscounts.length; index += 1) {
        const [name, minQty, maxQty, rate] = quantityDiscounts[index];
        const existing = await client.query(
          "SELECT id FROM pricing_rules WHERE product_id = $1 AND type = 'volume' AND name = $2 LIMIT 1",
          [productId, name]
        );
        if (existing.rows[0]) continue;

        await client.query(
          `INSERT INTO pricing_rules (product_id, name, type, min_qty, max_qty, rate, description, priority)
           VALUES ($1, $2, 'volume', $3, $4, $5, $6, $7)`,
          [
            productId,
            name,
            minQty,
            maxQty,
            rate,
            `Illustrative quantity discount: ${name}`,
            index + 1,
          ]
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
