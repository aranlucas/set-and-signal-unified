import { useTranslation } from "react-i18next";
import ConfirmDialog from "./ConfirmDialog";

export type Confirmation = { title: string; message: string; onConfirm: () => void };

interface DeleteConfirmationProps {
  confirmation: Confirmation | null;
  onClose: () => void;
}

export function DeleteConfirmation({ confirmation, onClose }: DeleteConfirmationProps) {
  const { t } = useTranslation();

  return (
    confirmation && (
      <ConfirmDialog
        open
        title={confirmation.title}
        description={confirmation.message}
        confirmLabel={t("common.delete", "Delete")}
        danger
        onOpenChange={(open) => {
          if (!open) {
            onClose();
          }
        }}
        onConfirm={confirmation.onConfirm}
      />
    )
  );
}
