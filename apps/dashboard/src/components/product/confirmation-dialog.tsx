import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#components/ui/alert-dialog.tsx";
import { FormError } from "#components/product/form-error.tsx";

interface ConfirmationOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  action(): unknown;
}

type ConfirmAction = (options: ConfirmationOptions) => void;

interface PendingConfirmation {
  options: ConfirmationOptions;
}

const ConfirmationContext = createContext<ConfirmAction | null>(null);

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();

  const confirm = useCallback<ConfirmAction>((options) => {
    setError(undefined);
    setPending(false);
    setConfirmation({ options });
  }, []);

  const close = () => {
    if (pending) return;
    setConfirmation(null);
    setError(undefined);
  };

  const run = async () => {
    if (!confirmation || pending) return;
    setPending(true);
    setError(undefined);
    try {
      await confirmation.options.action();
      setConfirmation(null);
    } catch (nextError) {
      setError(nextError);
    } finally {
      setPending(false);
    }
  };

  return (
    <ConfirmationContext.Provider value={confirm}>
      {children}
      <AlertDialog open={Boolean(confirmation)} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent
          aria-busy={pending}
          onEscapeKeyDown={(event) => pending && event.preventDefault()}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation?.options.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmation?.options.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <FormError error={error} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant={confirmation?.options.destructive ? "destructive" : "primary"}
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                void run();
              }}
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : null}
              {confirmation?.options.confirmLabel ?? "确认"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConfirmationContext.Provider>
  );
}

export function useConfirmation(): ConfirmAction {
  const value = useContext(ConfirmationContext);
  if (!value) throw new Error("useConfirmation must be used inside ConfirmationProvider");
  return value;
}
