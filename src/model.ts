export const columns = {
  todo: "未着手",
  running: "実行中",
  attention: "要対応",
  review: "レビュー可",
  done: "完了",
};
export type Column = keyof typeof columns;
export type Status = Column | "paused" | "archived";
export interface Session {
  id: string;
  title: string;
  project_path: string;
  instruction: string;
  branch: string;
  worktree_path: string | null;
  agent: "Claude" | "Muse" | "Codex";
  agent_session_id?: string | null;
  depends_on?: string[];
  status: Status;
  attention_reason: "waiting" | "error" | null;
  issue_number: number | null;
  pr_number: number | null;
  created_at: number;
  updated_at: number;
  last_activity_at: number;
  sample: boolean;
  started: boolean;
  log: string;
}
export const lane = (s: Status) => (s === "paused" ? "running" : s);
export const badge = (s: Session) =>
  s.status === "archived"
    ? "アーカイブ"
    : s.status === "paused"
      ? "一時停止"
      : s.status === "attention"
        ? s.attention_reason === "error"
          ? "エラー停止"
          : "返答待ち"
        : columns[s.status];
export const nameOf = (path: string) => path.split("/").pop() || path;
export function matches(s: Session, project: string, status: string, q: string) {
  return (
    (!project || project === s.project_path) &&
    (!status || status === s.status) &&
    [s.title, s.project_path, s.branch, s.agent, s.instruction, s.issue_number, s.pr_number]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase())
  );
}
export function elapsed(start: number, end: number) {
  const minutes = Math.max(0, Math.floor((end - start) / 60));
  return minutes >= 60
    ? Math.floor(minutes / 60) + "時間 " + (minutes % 60) + "分"
    : minutes + "分";
}

export function dependencyWait(card: Session, all: Session[]) {
  if (card.status !== "todo" || card.started) return;
  const statuses = card.depends_on?.map((id) => all.find((s) => s.id === id)?.status);
  if (statuses?.includes("attention")) return "依存先が要対応";
  if (statuses?.includes(undefined)) return "依存先が不明";
  if (statuses?.some((status) => status !== "review" && status !== "done")) return "依存待ち";
}

export function dependencyLabel(id: string, all: Session[]) {
  const s = all.find((item) => item.id === id);
  return s
    ? s.title + "（" + (s.status === "attention" ? "要対応" : badge(s)) + "）"
    : "不明（" + id + "）";
}
