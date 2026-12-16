import { useTranslation } from "react-i18next";
import { useStore } from "@/app/store/useStore";
import { DEMO, REPO } from "@/shared/lib/demo";
import Icon from "@/shared/components/Icon";
import { Button } from "@/shared/ui/button";
import BrandMark from "@/shared/components/BrandMark";

export default function Login() {
  const { t } = useTranslation();

  // Demo build: no backend to sign in against — the only way in is the local guest profile.
  if (DEMO) {
    return (
      <div className="mx-auto flex min-h-screen w-full max-w-160 flex-col justify-center text-center">
        <BrandMark className="mx-auto size-18 text-primary" />
        <h1 className="mt-3 mb-1 font-heading text-4xl font-semibold tracking-tight">
          Set &amp; Signal
        </h1>
        <div className="mb-7.5 text-foreground/60">
          {t("account.demo.localOnlySummary", "Live demo — everything stays in this browser.")}
        </div>
        <Button variant="default" onClick={() => useStore.getState().setGuest(true)}>
          <Icon name="sparkles" />
          {t("account.demo.start", "Start the demo")}
        </Button>
        <div className="mt-4 mb-3 rounded-lg bg-card p-4 text-left text-sm leading-snug text-foreground/60">
          {t(
            "account.demo.description",
            "This demo runs entirely in your browser on example data — nothing is sent anywhere. Shared sign-in and sync across your devices come with the Set & Signal server, which you get by self-hosting it.",
          )}
        </div>
        <div className="mt-5.5 text-sm leading-relaxed text-muted-foreground">
          <a href={REPO} target="_blank" rel="noreferrer">
            {t("account.selfHostCta", "Self-host it in a minute →")}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-160 flex-col justify-center text-center">
      <BrandMark className="mx-auto size-18 text-primary" />
      <h1 className="mt-3 mb-1 font-heading text-4xl font-semibold tracking-tight">
        Set &amp; Signal
      </h1>
      <div className="mb-8.5 text-foreground/60">
        {t("account.tagline", "Your training, set by set.")}
      </div>

      <Button
        variant="default"
        onClick={() => {
          window.location.href = "/api/auth/login";
        }}
      >
        <Icon name="person" />
        {t("account.signWith", "Sign in with {{provider}}", { provider: "Shared Auth" })}
      </Button>
    </div>
  );
}
