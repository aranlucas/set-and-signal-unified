import { expect, test } from "vitest";
import workspace from "../../package.json";
import railpack from "../../railpack.json";

test("Railpack installs the same pnpm version as the workspace", () => {
  expect(`pnpm@${railpack.packages.pnpm}`).toBe(workspace.packageManager);
});
