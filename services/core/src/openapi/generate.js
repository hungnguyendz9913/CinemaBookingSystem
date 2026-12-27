import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCoreOpenApiDocument } from "./spec.js";

/**
 * Serialize a plain JSON-compatible JS value into deterministic YAML 1.2 without external deps.
 * @param {unknown} value
 * @param {number} [indent]
 * @returns {string}
 */
export function toYaml(value, indent = 0) {
  const pad = " ".repeat(indent);
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return value
      .map((item) => {
        if (item !== null && typeof item === "object") {
          const nested = toYaml(item, indent + 2);
          const lines = nested.split("\n");
          return `${pad}- ${lines[0].trimStart()}\n${lines.slice(1).join("\n")}`.trimEnd();
        }
        return `${pad}- ${toYaml(item, indent + 2)}`;
      })
      .join("\n");
  }
  if (typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return "{}";
    return entries
      .map(([key, val]) => {
        const formattedKey = /^[A-Za-z0-9_-]+$/.test(key)
          ? key
          : JSON.stringify(key);
        if (val !== null && typeof val === "object") {
          if (Array.isArray(val) && val.length === 0) {
            return `${pad}${formattedKey}: []`;
          }
          if (!Array.isArray(val) && Object.keys(val).length === 0) {
            return `${pad}${formattedKey}: {}`;
          }
          return `${pad}${formattedKey}:\n${toYaml(val, indent + 2)}`;
        }
        return `${pad}${formattedKey}: ${toYaml(val, indent + 2)}`;
      })
      .join("\n");
  }
  return String(value);
}

const DEFAULT_OUTPUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../openapi.yaml");

/** @param {ReturnType<typeof buildCoreOpenApiDocument>} document */
const renderYaml = (document) => `${toYaml(document)}\n`;

/**
 * Compare a committed file with the generated document without writing it.
 * @param {string} [path]
 * @returns {number | null} First differing line, or null when the file is current.
 */
export function findCoreOpenApiDrift(path = DEFAULT_OUTPUT) {
  const expected = renderYaml(buildCoreOpenApiDocument()).split("\n");
  const actual = readFileSync(path, "utf8").replaceAll("\r\n", "\n").split("\n");
  for (let line = 0; line < Math.max(expected.length, actual.length); line += 1) {
    if (expected[line] !== actual[line]) return line + 1;
  }
  return null;
}

/**
 * Write services/core/openapi.yaml from the live Zod-derived OpenAPI 3.1 document.
 * @param {string} [outputPath]
 */
export function writeCoreOpenApiFile(outputPath) {
  const target = outputPath ?? DEFAULT_OUTPUT;
  const document = buildCoreOpenApiDocument();
  writeFileSync(target, renderYaml(document), "utf8");
  return { target, document };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv[2] === "--check") {
    const line = findCoreOpenApiDrift(process.argv[3]);
    if (line === null) {
      console.log("Core OpenAPI YAML is up to date");
    } else {
      console.error(`Core OpenAPI YAML is stale from line ${line}. Run: pnpm --filter ./services/core run openapi:generate`);
      process.exitCode = 1;
    }
  } else {
    const { target } = writeCoreOpenApiFile();
    console.log(`Generated Core OpenAPI 3.1 spec at ${target}`);
  }
}
