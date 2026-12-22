import React, {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";
import type { BottomPanelLayoutState } from "src/view/browser/state/tabs/tab-store-types";

export interface WritePanelInsertRequest {
  id: number;
  text: string;
  threadUrl?: string;
}

/** 書き込み専用の下部パネルの開閉と、入力欄への追記・フォーカスの要求。 */
interface BottomPanelContextValue {
  isOpen: boolean;
  writePanelInsertRequest: WritePanelInsertRequest | null;
  writePanelFocusRequestId: number | null;
  openPanel: () => void;
  requestWritePanelFocus: () => void;
  consumeWritePanelFocusRequest: (requestId: number) => void;
  openWritePanelWithText: (text: string, threadUrl?: string) => void;
  closePanel: () => void;
  togglePanel: () => void;
  clearWritePanelInsertRequest: (requestId: number) => void;
}

const BottomPanelContext = createContext<BottomPanelContextValue | null>(null);

interface BottomPanelProviderProps {
  children: ReactNode;
  /** 前回の開閉状態。ペインごとにセッションへ保存する。 */
  layout?: BottomPanelLayoutState;
  onLayoutChange?: (patch: BottomPanelLayoutState) => void;
}

export const BottomPanelProvider: React.FC<BottomPanelProviderProps> = ({
  children,
  layout,
  onLayoutChange,
}) => {
  const nextWritePanelInsertIdRef = useRef(0);
  const nextWritePanelFocusIdRef = useRef(0);
  const [isOpen, setIsOpen] = useState(layout?.isOpen ?? false);
  const [writePanelInsertRequest, setWritePanelInsertRequest] =
    useState<WritePanelInsertRequest | null>(null);
  const [writePanelFocusRequestId, setWritePanelFocusRequestId] = useState<number | null>(null);

  const requestWritePanelFocus = useCallback(() => {
    nextWritePanelFocusIdRef.current += 1;
    setWritePanelFocusRequestId(nextWritePanelFocusIdRef.current);
  }, []);

  const consumeWritePanelFocusRequest = useCallback((requestId: number) => {
    setWritePanelFocusRequestId((current) => (current === requestId ? null : current));
  }, []);

  const openPanel = useCallback(() => {
    setIsOpen(true);
    onLayoutChange?.({ isOpen: true });
  }, [onLayoutChange]);

  const closePanel = useCallback(() => {
    setIsOpen(false);
    onLayoutChange?.({ isOpen: false });
  }, [onLayoutChange]);

  const togglePanel = useCallback(() => {
    if (isOpen) {
      closePanel();
    } else {
      openPanel();
    }
  }, [closePanel, isOpen, openPanel]);

  const openWritePanelWithText = useCallback(
    (text: string, threadUrl?: string) => {
      // 変更理由: 右クリックの「返信」はクリップボード経由だと既存入力を壊しやすいため、
      // 書き込みパネルを開いたうえで本文へ直接追記できる要求として扱う。
      openPanel();
      nextWritePanelInsertIdRef.current += 1;
      setWritePanelInsertRequest({
        id: nextWritePanelInsertIdRef.current,
        text,
        threadUrl,
      });
    },
    [openPanel],
  );

  const clearWritePanelInsertRequest = useCallback((requestId: number) => {
    setWritePanelInsertRequest((prev) => {
      if (prev?.id !== requestId) {
        return prev;
      }
      return null;
    });
  }, []);

  return (
    <BottomPanelContext.Provider
      value={{
        isOpen,
        writePanelInsertRequest,
        writePanelFocusRequestId,
        openPanel,
        requestWritePanelFocus,
        consumeWritePanelFocusRequest,
        openWritePanelWithText,
        closePanel,
        togglePanel,
        clearWritePanelInsertRequest,
      }}
    >
      {children}
    </BottomPanelContext.Provider>
  );
};

export function useBottomPanel(): BottomPanelContextValue {
  const ctx = useContext(BottomPanelContext);
  if (!ctx) {
    throw new Error("useBottomPanel must be used within BottomPanelProvider");
  }
  return ctx;
}

// 別窓のポータルはペイン配下のBottomPanelProviderを持たないため、
// 書き込みUIの表示場所を移しても同じコンポーネントを再利用できるようにする。
export function useOptionalBottomPanel(): BottomPanelContextValue | null {
  return useContext(BottomPanelContext);
}
