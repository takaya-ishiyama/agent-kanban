import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  dependencyWait,
  dependencyLabel,
  columns,
  lane,
  nameOf,
  badge,
  matches,
  elapsed,
  type Session,
  type Column,
} from "./model";
import "./style.css";

declare global {
  interface Window {
    __TAURI__: { core: { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
  }
}
const { invoke } = window.__TAURI__.core;
const keys = Object.keys(columns) as Column[];
const agentName = (s: Session) =>
  s.agent === "Claude" ? "Claude Code" : s.agent === "Codex" ? "Codex" : "Muse";
function GithubInfo({ session }: { session: Session }) {
  const [items, update] = useState<string[]>([]);
  const { id, issue_number, pr_number, sample } = session;
  useEffect(() => {
    if (sample) return;
    let active = true;
    void Promise.all(
      [issue_number, pr_number].map(async (number, i) => {
        if (!number) return "";
        const info = await invoke<{ title: string; state: string } | null>("github", {
          id,
          pr: !!i,
          open: false,
        }).catch(() => null);
        return info ? "#" + number + " · " + info.state + " · " + info.title : "";
      }),
    ).then((rows) => {
      if (active) update(rows.filter(Boolean));
    });
    return () => {
      active = false;
    };
  }, [id, issue_number, pr_number, sample]);
  return (
    <>
      {items.map((row) => (
        <p key={row}>{row}</p>
      ))}
    </>
  );
}
function App() {
  const [sessions, set] = useState<Session[]>([]),
    [project, pick] = useState(""),
    [filter, select] = useState(""),
    [q, search] = useState("");
  const [id, show] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [hover, over] = useState("");
  const [editing, edit] = useState<Session | null>(null);
  const [dir, path] = useState(""),
    [instruction, write] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    version = useRef(0),
    pending = useRef(false);
  const all = sessions.filter((s) => s.status !== "archived");
  const detail = all.find((s) => s.id === id);
  const projects = [...new Set(all.map((s) => s.project_path))];
  const scope = all.filter((s) => !project || project === s.project_path);
  const shown = scope.filter((s) => matches(s, project, filter, q));
  const count = (state: string, list = scope) => list.filter((s) => s.status === state).length;
  const errors = scope.filter((s) => s.attention_reason === "error").length;
  const samples = all.some((s) => s.sample);
  async function sync(cmd = "list_sessions", args = {}) {
    const poll = cmd === "list_sessions";
    if (pending.current && poll) return false;
    if (!poll) {
      lock(true);
      fail("");
    }
    const v = ++version.current;
    pending.current = true;
    try {
      const data = await invoke<Session[]>(cmd, args);
      if (v === version.current) {
        set(data);
        pick((old) =>
          data.some((s) => s.status !== "archived" && s.project_path === old) ? old : "",
        );
      }
      return true;
    } catch (e) {
      fail(String(e));
      return false;
    } finally {
      if (v === version.current) {
        pending.current = false;
        lock(false);
      }
    }
  }
  useEffect(() => {
    void sync();
    const t = setInterval(() => void sync(), 4000);
    return () => clearInterval(t);
  }, []);
  function change(id: string, status: string) {
    if (!busy && all.some((s) => s.id === id)) void sync("update_session", { id, status });
  }
  function add() {
    edit(null);
    fail("");
    path(project.startsWith("/demo/") ? "" : project);
    dialog.current?.showModal();
  }
  function refs(s: Session) {
    return [s.issue_number, s.pr_number].map(
      (num, i) =>
        num && (
          <button
            className="link"
            key={i}
            disabled={s.sample}
            onClick={async (e) => {
              e.stopPropagation();
              try {
                if (!(await invoke("github", { id: s.id, pr: !!i, open: true })))
                  fail("gh で開けませんでした");
              } catch (e) {
                fail(String(e));
              }
            }}
          >
            {i ? "PR" : "Issue"} #{num}
          </button>
        ),
    );
  }
  return (
    <main>
      <aside>
        <h2>
          <b>▥</b> agent-kanban
        </h2>
        <small>プロジェクト</small>
        {["", ...projects].map((p) => {
          const n = count(
            "attention",
            all.filter((s) => !p || s.project_path === p),
          );
          return (
            <button
              key={p}
              title={p}
              className={project === p ? "active" : ""}
              onClick={() => pick(p)}
            >
              <span>{p ? "◇  " + nameOf(p) : "▦  すべて"}</span>
              {n > 0 && <strong>{n}</strong>}
            </button>
          );
        })}
        <button disabled={busy} className="seed" onClick={() => sync("seed", { clear: samples })}>
          {samples ? "サンプルを消去" : "サンプルを投入"}
        </button>
      </aside>
      <section className="workspace">
        <header>
          <select aria-label="プロジェクト" value={project} onChange={(e) => pick(e.target.value)}>
            <option value="">全プロジェクト</option>
            {projects.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <select aria-label="状態" value={filter} onChange={(e) => select(e.target.value)}>
            <option value="">すべて</option>
            <option value="attention">要対応のみ</option>
            <option value="running">実行中</option>
            <option value="review">レビュー可</option>
          </select>
          <input
            type="search"
            placeholder="検索…"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          <button className="primary" onClick={add}>
            ＋ セッション追加
          </button>
        </header>
        <div className="summary">
          <b className="attention">● 要対応 {count("attention")}件</b>
          <span>
            返答待ち {count("attention") - errors}　エラー停止 {errors}
          </span>
          <b className="running">● 実行中 {count("running")}件</b>
          <b>
            ✓ 完了 {count("done")}/{scope.length}
          </b>
        </div>
        {!dialog.current?.open && error && (
          <button role="alert" onClick={() => fail("")}>
            {error} ×
          </button>
        )}
        <div className="board">
          {keys.map((k) => {
            const cards = shown.filter((s) => lane(s.status) === k);
            return (
              <div
                key={k}
                className={"lane " + k + (hover === k ? " hover" : "")}
                onDragOver={(e) => {
                  e.preventDefault();
                  over(k);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  over("");
                  change(e.dataTransfer.getData("text/plain"), k);
                }}
              >
                <h3>
                  ●　{columns[k]} <em>{cards.length}</em>
                </h3>
                {cards.map((s) => (
                  <article
                    key={s.id}
                    draggable={!busy}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", s.id)}
                    onDragEnd={() => over("")}
                    onClick={() => show(s.id)}
                  >
                    <div className="row">
                      <span title={s.project_path}>{nameOf(s.project_path)}</span>
                      <label className={s.attention_reason === "waiting" ? "waiting" : s.status}>
                        {dependencyWait(s, sessions) ?? badge(s)}
                      </label>
                    </div>
                    <button className="title" onClick={() => show(s.id)}>
                      {s.title}
                    </button>
                    <div className="branch" title={s.worktree_path || s.branch}>
                      ⑂ {s.branch || "—"} {s.worktree_path && " · WT"}
                    </div>
                    <div>{refs(s)}</div>
                    <div className="row foot">
                      <span>
                        {s.sample ? "例 · " : ""}
                        {agentName(s)}
                      </span>
                      {elapsed(
                        s.created_at,
                        s.status === "done" ? s.updated_at : Date.now() / 1000,
                      )}
                    </div>
                  </article>
                ))}
                {!cards.length && (
                  <div className="empty">
                    {k === "todo" ? <button onClick={add}>＋ 追加</button> : "—"}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <footer>
          <input
            placeholder="新しいセッションへの指示を入力…"
            value={instruction}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
            }}
          />
          <button onClick={add}>追加へ ↗</button>
        </footer>
      </section>
      {detail && (
        <div className="overlay" onClick={() => show("")}>
          <section className="drawer" onClick={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => show("")}>
              ✕
            </button>
            <small>
              {agentName(detail)} · {badge(detail)}
            </small>
            <h2>{detail.title}</h2>
            <p>
              {detail.worktree_path || detail.project_path} · {detail.branch}
            </p>
            {!!detail.depends_on?.length && (
              <section>
                <strong>依存先　{dependencyWait(detail, sessions)}</strong>
                <ul>
                  {detail.depends_on.map((dep) => (
                    <li key={dep}>{dependencyLabel(dep, sessions)}</li>
                  ))}
                </ul>
              </section>
            )}
            {refs(detail)}
            <GithubInfo key={detail.id} session={detail} />
            <h3>指示文</h3>
            <p>{detail.instruction}</p>
            {detail.status === "todo" && !detail.started && (
              <button
                disabled={busy}
                onClick={() => {
                  fail("");
                  edit(detail);
                  path(detail.project_path);
                  dialog.current?.showModal();
                }}
              >
                編集
              </button>
            )}
            {detail.status === "todo" && detail.started && !detail.sample && (
              <p>起動済みのため編集できません。指示の変更は追加指示で送ってください。</p>
            )}
            {detail.started && !detail.sample && (
              <form
                key={id}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const text = String(new FormData(form).get("text") ?? "");
                  if (!busy && text.trim() && (await sync("send_instruction", { id, text })))
                    form.reset();
                }}
              >
                <div className="row">
                  <input
                    name="text"
                    aria-label="追加指示"
                    placeholder="追加指示"
                    required
                    disabled={busy}
                  />
                  <button disabled={busy} className="primary">
                    送信
                  </button>
                </div>
              </form>
            )}
            <h3>ログ末尾</h3>
            <pre>{detail.log || (detail.sample ? "[sample] " + badge(detail) : "出力なし")}</pre>
            <div className="actions">
              <button
                disabled={!detail.started}
                onClick={() => invoke("terminal", { id }).catch((e) => fail(String(e)))}
              >
                ターミナルを開く
              </button>
              <button
                disabled={busy || detail.status === "paused" || (!detail.started && !detail.sample)}
                onClick={() => change(id, "paused")}
              >
                一時停止
              </button>
              <button
                disabled={busy || detail.status === "running"}
                className="primary"
                onClick={() => change(id, "running")}
              >
                {detail.started || detail.status === "paused" ? "再開" : "起動"}
              </button>
              <button disabled={busy} onClick={() => change(id, "archived")}>
                アーカイブ
              </button>
            </div>
            <p>アーカイブ後も tmux と worktree は残ります。</p>
            {error && (
              <button role="alert" onClick={() => fail("")}>
                {error} ×
              </button>
            )}
          </section>
        </div>
      )}
      <dialog ref={dialog} onClose={() => edit(null)}>
        <form
          key={editing?.id ?? "new"}
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              data = new FormData(form);
            const ok = await sync(editing ? "edit_session" : "create_session", {
              id: editing?.id,
              draft: {
                title: data.get("title"),
                project_path: dir,
                instruction: data.get("instruction"),
                agent: data.get("agent"),
                depends_on: data.getAll("depends_on"),
                worktree: data.has("worktree"),
                issue_number: Number(data.get("issue")) || null,
                pr_number: Number(data.get("pr")) || null,
              },
            });
            if (ok) {
              dialog.current?.close();
              form.reset();
              if (editing) return;
              write("");
              pick("");
              select("");
              search("");
            }
          }}
        >
          <h2>{editing ? "セッション編集" : "セッション追加"}</h2>
          <label>プロジェクト</label>
          <div className="row">
            <input
              required
              placeholder="/path/to/project"
              value={dir}
              onChange={(e) => path(e.target.value)}
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  const d = await invoke<string | null>("plugin:dialog|open", {
                    options: { directory: true, multiple: false },
                  });
                  if (d) path(d);
                } catch (e) {
                  fail(String(e));
                }
              }}
            >
              参照…
            </button>
          </div>
          <label>
            タイトル
            <input name="title" defaultValue={editing?.title} required />
          </label>
          <label>
            指示文
            <textarea
              required
              rows={5}
              name="instruction"
              value={editing?.instruction ?? instruction}
              onChange={(e) => {
                if (editing) edit({ ...editing, instruction: e.target.value });
                else write(e.target.value);
              }}
            />
          </label>
          <div className="row">
            <select defaultValue={editing?.agent} name="agent" aria-label="エージェント">
              <option value="Claude">Claude Code</option>
              <option>Muse</option>
              <option>Codex</option>
            </select>
            {!editing && (
              <label>
                <input type="checkbox" name="worktree" /> worktree を作成
              </label>
            )}
          </div>
          {!editing && (
            <div className="row">
              <input name="issue" type="number" min="1" placeholder="Issue #" />
              <input name="pr" type="number" min="1" placeholder="PR #" />
            </div>
          )}
          <fieldset className="dependencies">
            <legend>依存先（複数選択可）</legend>
            {all
              .filter((s) => !s.sample && s.id !== editing?.id)
              .map((s) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    name="depends_on"
                    value={s.id}
                    defaultChecked={editing?.depends_on?.includes(s.id)}
                  />
                  {dependencyLabel(s.id, all)}
                </label>
              ))}
            {editing?.depends_on
              ?.filter((dep) => !all.some((s) => s.id === dep && !s.sample))
              .map((dep) => (
                <label key={dep}>
                  <input type="checkbox" name="depends_on" value={dep} defaultChecked />
                  {dependencyLabel(dep, sessions)}
                </label>
              ))}
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <div className="row">
            <button type="button" onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button className="primary" disabled={busy}>
              {editing ? "保存" : "未着手に追加"}
            </button>
          </div>
        </form>
      </dialog>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
