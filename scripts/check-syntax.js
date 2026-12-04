const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOTS = [path.join(__dirname, "..", "src"), __dirname];
const IGNORED_DIRS = new Set(["node_modules", ".git", "uploads", "production-files", "variable-data-output"]);
const files = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push(path.join(dir, entry.name));
    }
  }
}

for (const root of ROOTS) {
  if (fs.existsSync(root)) walk(root);
}

let failures = 0;

for (const file of files) {
  const source = fs.readFileSync(file, "utf8");
  try {
    new vm.Script(source, { filename: file });
  } catch (error) {
    failures += 1;
    console.error(`Syntax error in ${path.relative(process.cwd(), file)}`);
    console.error(`  ${error.message}`);
  }
}

if (failures > 0) {
  console.error(`\n${failures} file(s) failed the syntax check.`);
  process.exit(1);
}

console.log(`Syntax check passed for ${files.length} file(s).`);
