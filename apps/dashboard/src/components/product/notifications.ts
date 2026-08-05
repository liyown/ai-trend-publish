import { toast } from "sonner";
import { dashboardErrorMessage } from "#platform/api/dashboard-errors.ts";

export const notifications = {
  success(title: string, description?: string) {
    toast.success(title, { description });
  },
  error(title: string, error: unknown) {
    toast.error(title, { description: dashboardErrorMessage(error) });
  },
  info(title: string, description?: string) {
    toast.info(title, { description });
  },
};
