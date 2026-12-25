use agent_kanban::{gh, git, tmux, Agent, Reason, Result, Session, Status, Store};
use serde::Deserialize;
use std::{fs, sync::Mutex};
use tauri::{Manager, State};

type Db<'a> = State<'a, Mutex<Store>>;

fn write(db: Db<'_>, f: impl FnOnce(&mut Store) -> Result<bool>) -> Result<Vec<Session>> {
    let mut store = db.lock().map_err(|e| e.to_string())?;
    if f(&mut store)? {
        store.save()?;
    }
    // Keep archived dependency titles available to the detail panel.
    let referenced: std::collections::HashSet<_> = store
        .sessions
        .iter()
        .filter(|s| s.status != Status::Archived)
        .flat_map(|s| &s.depends_on)
        .collect();
    Ok(store
        .sessions
        .iter()
        .filter(|s| s.status != Status::Archived || referenced.contains(&s.id))
        .cloned()
        .collect())
}

#[tauri::command]
fn list_sessions(db: Db<'_>) -> Result<Vec<Session>> {
    write(db, |store| Ok(store.poll()))
}

#[derive(Deserialize)]
struct Draft {
    #[serde(default)]
    depends_on: Vec<String>,
    title: String,
    project_path: String,
    instruction: String,
    agent: Agent,
    worktree: bool,
    issue_number: Option<u32>,
    pr_number: Option<u32>,
}

#[tauri::command]
fn create_session(db: Db<'_>, draft: Draft) -> Result<Vec<Session>> {
    write(db, |store| {
        let mut s = Session::validated(
            &draft.title,
            &draft.project_path,
            &draft.instruction,
            draft.agent,
        )?;
        store.validate_dependencies(&s.id, &draft.depends_on)?;
        s.depends_on = draft.depends_on;
        s.issue_number = draft.issue_number;
        s.pr_number = draft.pr_number;
        if draft.worktree {
            s.branch = format!("agent/{}", &s.id[..10]);
            let target = store
                .path
                .with_file_name("worktrees")
                .join(&s.id)
                .to_string_lossy()
                .into_owned();
            git::create(&s.project_path, &s.branch, &target)?;
            s.worktree_path = Some(target);
        }
        store.sessions.insert(0, s);
        Ok(true)
    })
}

#[tauri::command]
fn edit_session(db: Db<'_>, id: String, draft: Draft) -> Result<Vec<Session>> {
    write(db, |store| {
        store.validate_dependencies(&id, &draft.depends_on)?;
        let s = store
            .sessions
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or("セッションがありません")?;
        s.edit(
            &draft.title,
            &draft.project_path,
            &draft.instruction,
            draft.agent,
        )?;
        s.depends_on = draft.depends_on;
        Ok(true)
    })
}

#[tauri::command]
fn send_instruction(db: Db<'_>, id: String, text: String) -> Result<Vec<Session>> {
    write(db, |store| {
        let s = store
            .sessions
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or("セッションがありません")?;
        let status = s.status;
        s.send_instruction(&text)?;
        Ok(s.status != status)
    })
}

#[tauri::command]
fn update_session(db: Db<'_>, id: String, status: Status) -> Result<Vec<Session>> {
    write(db, |store| {
        let s = store
            .sessions
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or("セッションがありません")?;
        s.transition(status)?;
        Ok(true)
    })
}

#[tauri::command]
fn delete_session(db: Db<'_>, id: String) -> Result<Vec<Session>> {
    write(db, |store| {
        store.sessions.retain(|s| s.id != id);
        Ok(true)
    })
}

#[tauri::command]
fn terminal(db: Db<'_>, id: String) -> Result<()> {
    let store = db.lock().map_err(|e| e.to_string())?;
    if !store
        .sessions
        .iter()
        .any(|s| s.id == id && s.started && !s.sample)
    {
        return Err("未起動です".into());
    }
    tmux::capture(&id)?;
    tmux::terminal(&id)
}

#[tauri::command]
async fn github(db: Db<'_>, id: String, pr: bool, open: bool) -> Result<Option<gh::Info>> {
    let (path, number) = {
        let store = db.lock().map_err(|e| e.to_string())?;
        let s = store
            .sessions
            .iter()
            .find(|s| s.id == id && !s.sample)
            .ok_or("サンプルはリンクなし")?;
        (
            s.project_path.clone(),
            if pr { s.pr_number } else { s.issue_number },
        )
    };
    let number = number.ok_or("番号なし")?;
    tauri::async_runtime::spawn_blocking(move || gh::view(&path, pr, number, open))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn seed(db: Db<'_>, clear: bool) -> Result<Vec<Session>> {
    use Status::*;
    write(db, |store| {
        store.sessions.retain(|s| !s.sample);
        if clear {
            return Ok(true);
        }
        for (i, (title, project, branch, state)) in [
            ("検索結果の並び順を調整", "atlas", "fix/search", Todo),
            ("設定画面の多言語対応", "orbit", "feat/i18n", Running),
            ("API の型定義を更新", "atlas", "feat/schema", Running),
            ("認証フローの統合テスト", "atlas", "test/auth", Attention),
            ("CI キャッシュの修正", "orbit", "fix/cache", Attention),
            ("通知センターの実装", "orbit", "feat/inbox", Review),
            ("依存パッケージの更新", "atlas", "chore/deps", Done),
        ]
        .into_iter()
        .enumerate()
        {
            let mut s = Session::new(
                title.into(),
                format!("/demo/{project}"),
                format!("{title}を行い、テスト結果を報告してください。"),
                if i % 2 == 0 {
                    Agent::Claude
                } else {
                    Agent::Muse
                },
            );
            s.sample = true;
            s.created_at -= (i as u64 + 1) * 425;
            s.branch = branch.into();
            s.issue_number = Some(124 + i as u32);
            if i >= 5 {
                s.pr_number = Some(180 + i as u32);
            }
            s.change(state, (i == 4).then_some(Reason::Error));
            store.sessions.push(s);
        }
        Ok(true)
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(dir.join("worktrees"))?;
            app.manage(Mutex::new(
                Store::load(dir.join("sessions.json")).map_err(std::io::Error::other)?,
            ));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_sessions,
            create_session,
            edit_session,
            send_instruction,
            update_session,
            delete_session,
            seed,
            terminal,
            github
        ])
        .run(tauri::generate_context!())
        .expect("agent-kanban failed");
}
