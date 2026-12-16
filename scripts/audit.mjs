import { parseAllDocuments } from "yaml";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

export function inventory(keys) {
  return Object.fromEntries(
    keys.map((key, index) => {
      const split = key.lastIndexOf("@");
      if (split <= 0) throw new Error("Unsupported lock entry: " + key);
      return [
        "node_modules/pkg-" + index,
        { name: key.slice(0, split), version: key.slice(split + 1) },
      ];
    }),
  );
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const keys = new Set();
  for (const doc of parseAllDocuments(readFileSync("pnpm-lock.yaml", "utf8"))) {
    if (doc.errors.length) throw doc.errors[0];
    for (const key of Object.keys(doc.toJS().packages ?? {})) keys.add(key);
  }
  if (!keys.size) throw new Error("Empty audit inventory");
  const packages = inventory([...keys]);
  const dependencies = Object.fromEntries(
    Object.entries(packages).map(([path, pkg]) => [
      path.slice("node_modules/".length),
      "npm:" + pkg.name + "@" + pkg.version,
    ]),
  );
  const cwd = mkdtempSync(join(tmpdir(), "cinema-audit-"));
  try {
    writeFileSync(
      join(cwd, "package.json"),
      JSON.stringify({ private: true, dependencies }),
    );
    writeFileSync(
      join(cwd, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { dependencies }, ...packages },
      }),
    );
    console.log("Locked package versions:", keys.size);
    execSync("npm audit", { cwd, stdio: "inherit" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
