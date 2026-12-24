import { translate } from "@/i18n/translate";
import { toast } from "@/shared/lib/toast";

// React does not observe a returned promise. Use only at the event boundary,
// after validation and any action-specific recovery have had a chance to run.
export function handleAction(result: Promise<unknown> | void): void {
  if (result) {
    result.catch((error) => {
      console.error(error);
      toast(translate("common.actionFailed", "That didn’t work. Please try again."));
    });
  }
}
