import { toast } from "sonner";
import { formatErrorMessage } from "#platform/api/errors.ts";

export const notifications = {
  success(title: string, description?: string) {
    toast.success(title, { description });
  },
  error(title: string, error: unknown) {
    toast.error(title, { description: formatErrorMessage(error) });
  },
  info(title: string, description?: string) {
    toast.info(title, { description });
  },
};
