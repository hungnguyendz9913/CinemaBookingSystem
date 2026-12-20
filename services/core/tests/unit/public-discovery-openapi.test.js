import {
  cinemaOptionSchema,
  discoveryMovieSchema,
  pageSchema,
  suggestionSchema,
} from "@cinema-booking-system/shared/schemas";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

const MOVIES_PATH = "/api/v1/movies";
const SUGGESTIONS_PATH = "/api/v1/movies/suggestions";
const CLUSTERS_PATH = "/api/v1/cinema-clusters";

const discoveryMoviePageSchema = pageSchema(discoveryMovieSchema);
const suggestionsResponseSchema = z.strictObject({
  items: z.array(suggestionSchema),
});
const cinemaOptionPageSchema = pageSchema(cinemaOptionSchema);

describe("PUB-01–03 OpenAPI", () => {
  const document = buildCoreOpenApiDocument();

  it.each([
    [MOVIES_PATH, "PUB-01", "DiscoveryMoviePage", discoveryMoviePageSchema],
    [SUGGESTIONS_PATH, "PUB-02", "SuggestionsResponse", suggestionsResponseSchema],
    [CLUSTERS_PATH, "PUB-03", "CinemaOptionPage", cinemaOptionPageSchema],
  ])(
    "documents %s (%s) with public security, Cache-Control: no-store, errors, and valid example",
    (path, operationTag, schemaRefName, schema) => {
      const operation = document.paths?.[path]?.get;
      expect(operation).toBeDefined();
      expect(operation.tags).toEqual(["Public Discovery"]);
      expect(operation.security).toEqual([]);
      expect(operation.summary).toContain(operationTag);

      const okResponse = operation.responses[200];
      expect(okResponse.headers?.["Cache-Control"]?.schema).toMatchObject({
        type: "string",
        enum: ["no-store"],
      });
      expect(okResponse.content["application/json"]).toEqual(
        expect.objectContaining({
          schema: { $ref: `#/components/schemas/${schemaRefName}` },
          example: expect.any(Object),
        }),
      );
      expect(
        schema.safeParse(okResponse.content["application/json"].example).success,
      ).toBe(true);

      for (const code of [422, 429, 500]) {
        expect(operation.responses[code]).toBeDefined();
      }
    },
  );

  it("documents exact query parameters for PUB-01, PUB-02, and PUB-03", () => {
    const queryNames = (path) =>
      document.paths[path]?.get?.parameters?.flatMap((parameter) =>
        "in" in parameter && parameter.in === "query" ? [parameter.name] : [],
      );

    expect(queryNames(MOVIES_PATH)).toEqual([
      "page",
      "pageSize",
      "q",
      "cinemaClusterId",
      "date",
      "format",
      "timeSlot",
      "sort",
    ]);
    expect(queryNames(SUGGESTIONS_PATH)).toEqual([
      "q",
      "limit",
      "cinemaClusterId",
      "date",
      "format",
      "timeSlot",
    ]);
    expect(queryNames(CLUSTERS_PATH)).toEqual(["page", "pageSize", "q"]);
  });

  it("documents RATE_LIMIT_EXCEEDED with Retry-After on PUB-02 429 response", () => {
    const rateLimitResponse =
      document.paths[SUGGESTIONS_PATH]?.get?.responses?.[429];
    expect(rateLimitResponse.description).toMatch(/RATE_LIMIT_EXCEEDED/);
    expect(rateLimitResponse.description).toMatch(/Retry-After/);
  });
});
