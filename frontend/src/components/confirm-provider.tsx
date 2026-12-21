import { createContext, useCallback, useContext, useState } from "react";
import type { ReactNode } from "react";
import Modal from "./modal";

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

type ConfirmFn = (options: ConfirmOptions | string) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

function normalize(input: ConfirmOptions | string): ConfirmOptions {
  return typeof input === "string" ? { message: input } : input;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  const confirm = useCallback<ConfirmFn>((input) => {
    return new Promise<boolean>((resolve) => {
      setPending({ options: normalize(input), resolve });
    });
  }, []);

  const settle = (value: boolean) => {
    pending?.resolve(value);
    setPending(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending ? (
        <Modal
          title={pending.options.title ?? "请确认"}
          onClose={() => settle(false)}
          footer={
            <>
              <button type="button" className="button" onClick={() => settle(false)}>
                {pending.options.cancelLabel ?? "取消"}
              </button>
              <button
                type="button"
                className={`button ${pending.options.danger ? "danger-solid" : "primary"}`}
                onClick={() => settle(true)}
              >
                {pending.options.confirmLabel ?? "确定"}
              </button>
            </>
          }
        >
          <p className="confirm-message">{pending.options.message}</p>
        </Modal>
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm 必须在 ConfirmProvider 内使用");
  return confirm;
}
