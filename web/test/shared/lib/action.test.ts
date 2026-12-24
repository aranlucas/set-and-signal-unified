import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { handleAction } from "@/shared/lib/action";

afterEach(() => {
  vi.restoreAllMocks();
});

it("reports a rejected UI action once without displaying raw error details", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = new Error("internal failure details");
  const before = toast.getHistory().length;
  handleAction(Promise.reject(error));

  await vi.waitFor(() => expect(log).toHaveBeenCalledWith(error));
  expect(toast.getHistory().slice(before)).toMatchObject([
    { title: "That didn’t work. Please try again." },
  ]);
});

it("does not add feedback for successful, synchronous or locally recovered actions", async () => {
  const before = toast.getHistory().length;
  const recovered = Promise.reject(new Error("invalid input")).catch(() => "field error");
  handleAction();
  handleAction(Promise.resolve());
  handleAction(recovered);
  await recovered;
  expect(toast.getHistory()).toHaveLength(before);
});
