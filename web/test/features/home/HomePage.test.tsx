import { renderWithTranslations } from "@test/render-with-i18n";
import { afterEach, expect, it, vi } from "vitest";

import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function homeOf(name: string) {
  // Static rendering shows the store's first state, which comes from the browser's storage.
  const user = JSON.stringify({ id: "u1", name, admin: false });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === "gym_user@v1" ? user : null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  const { default: Home } = await import("@/features/home/HomePage");
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });

  return renderWithTranslations(
    <RouterContextProvider router={router}>
      <Home />
    </RouterContextProvider>,
  );
}

it.each(["Ana Example", "  Ana\tExample "])("greets %j by first name", async (name) => {
  expect(await homeOf(name)).toContain("Welcome back, Ana.");
});

it.each(["", "  \t "])("omits the greeting for a blank name %j", async (name) => {
  const page = await homeOf(name);
  expect(page).not.toContain("Welcome back");
  expect(page).toContain("Consistency compounds.");
});
