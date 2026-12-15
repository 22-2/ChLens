// 旧セッションに窓IDがないペインも、この本窓に所属する。
export const MAIN_WINDOW_ID = "main";

export type PaneDirection = "row" | "column";

export interface WorkspaceWindow {
  id: string;
  kind: "main" | "aux";
  activePaneId: string;
  // 2ペインの並べ方。row は左右、column は上下。未指定は従来どおり左右に並べる。
  paneDirection?: PaneDirection;
  bounds?: { left: number; top: number; width: number; height: number };
}
