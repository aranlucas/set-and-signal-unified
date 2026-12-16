import type { ConfigContext, ExpoConfig } from "expo/config";

// Expo's config supports a separate local QA install without touching an
// existing Fivefold installation or changing its upgrade identity.
export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const base = {
    ...config,
    name: config.name ?? "Set & Signal",
    slug: config.slug ?? "fivefold-5x5",
  };

  const qa = process.env.FITNESS_QA === "1";
  const scheme = qa ? "setandsignalqa" : "fivefold";

  return {
    ...base,
    name: qa ? "Set & Signal QA" : base.name,
    scheme,
    android: {
      ...base.android,
      package: qa ? "app.fivefold.lifts.qa" : "app.fivefold.lifts",
      intentFilters: [
        ...(base.android?.intentFilters ?? []),
        {
          action: "VIEW",
          category: ["BROWSABLE", "DEFAULT"],
          data: [{ scheme, host: "auth", path: "/oauth" }],
        },
      ],
    },
  };
}
