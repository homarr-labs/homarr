import { expect, test, vi } from "vitest";

import { openApiDocument } from "../open-api";

vi.mock("@homarr/auth", () => ({}));

test("OpenAPI documentation should expose board automation endpoints", () => {
  const document = openApiDocument("https://homarr.dev");

  expect(document.info.version).toBe("1.1.0");
  expect(document.paths).toHaveProperty("/api/boards/{id}/settings");
  expect(document.paths).toHaveProperty("/api/boards/{id}/duplicate");
  expect(document.paths).toHaveProperty("/api/boards/{boardId}/items/{itemId}/layouts/{layoutId}");
  expect(document.paths).toHaveProperty("/api/settings/board");
});

test("OpenAPI documentation should expose user group membership endpoint", () => {
  const document = openApiDocument("https://homarr.dev");

  expect(document.paths).toHaveProperty("/api/users/{userId}/groups");
});

test("OpenAPI documentation should expose group endpoints", () => {
  const document = openApiDocument("https://homarr.dev");

  expect(document.paths).toHaveProperty("/api/groups");
  expect(document.paths).toHaveProperty("/api/groups/{id}");
  expect(document.paths).toHaveProperty("/api/groups/{id}/settings");
  expect(document.paths).toHaveProperty("/api/groups/positions");
  expect(document.paths).toHaveProperty("/api/groups/{groupId}/permissions");
  expect(document.paths).toHaveProperty("/api/groups/{groupId}/members");
  expect(document.paths).toHaveProperty("/api/groups/{groupId}/members/{userId}");
});
