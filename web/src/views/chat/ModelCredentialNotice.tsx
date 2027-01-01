import { Icons } from "../../lib/Icons.tsx";
import { useI18n } from "../../store/i18n.ts";

/** Says before a message is sent that no AI model can answer it. */
export function ModelCredentialNotice() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      class="flex items-start gap-2 mx-4 mt-3 px-4 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-600 text-zinc-800 dark:text-zinc-200"
    >
      <Icons.AlertTriangle
        class="w-5 h-5 text-zinc-600 dark:text-zinc-400 flex-shrink-0"
        aria-hidden="true"
      />
      <p class="flex-1 text-sm">{t("modelCredentialMissing")}</p>
    </div>
  );
}
