pub mod git;
pub mod gh;
pub mod tmux;

use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, process::Command, time::{SystemTime, UNIX_EPOCH}};

pub type Result<T> = std::result::Result<T, String>;

pub fn run(cmd: &mut Command) -> Result<String> {
    let out = cmd.output().map_err(|e| format!("{:?}: {e}", cmd.get_program()))?;
    if !out.status.success() {
        return Err(format!("{:?}: {} {}", cmd.get_program(), out.status, String::from_utf8_lossy(&out.stderr)));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_owned())
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all="snake_case")]
pub enum Status { Todo, Running, Attention, Review, Done, Paused, Archived }

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all="snake_case")]
pub enum Reason { Waiting, Error }

#[derive(Serialize, Deserialize, Clone, Copy)]
pub enum Agent { Claude, Muse, Codex }

impl Agent {
    pub fn executable(self) -> &'static str {
        match self { Self::Claude => "claude", Self::Muse => "muse", Self::Codex => "codex" }
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Session {
    pub id: String,
    pub title: String,
    pub instruction: String,
    pub project_path: String,
    pub branch: String,
    pub worktree_path: Option<String>,
    pub agent: Agent,
    pub status: Status,
    pub attention_reason: Option<Reason>,
    pub issue_number: Option<u32>,
    pub pr_number: Option<u32>,
    pub created_at: u64,
    pub updated_at: u64,
    pub last_activity_at: u64,
    pub sample: bool,
    pub started: bool,
    #[serde(skip_deserializing, default)]
    pub log: String,
}

impl Session {
    pub fn new(title: String, project_path: String, instruction: String, agent: Agent) -> Self {
        let time = now();
        Self {
            id: uuid::Uuid::new_v4().simple().to_string(), title, project_path, instruction, agent,
            branch: String::new(), worktree_path: None, status: Status::Todo, attention_reason: None,
            issue_number: None, pr_number: None, created_at: time, updated_at: time,
            last_activity_at: time, sample: false, started: false, log: String::new(),
        }
    }

    pub fn change(&mut self, status: Status, reason: Option<Reason>) {
        self.status = status;
        self.attention_reason = if status == Status::Attention { Some(reason.unwrap_or(Reason::Waiting)) } else { None };
        self.updated_at = now();
    }

    pub fn observe(&mut self, log: String) {
        if log == self.log { return; }
        self.log = log;
        self.last_activity_at = now();
        if let Some(reason) = tmux::detect(&self.log) {
            self.change(Status::Attention, Some(reason));
        } else if self.status == Status::Attention {
            self.change(Status::Running, None);
        }
    }
}

pub struct Store {
    pub path: PathBuf,
    pub sessions: Vec<Session>,
}

impl Store {
    pub fn load(path: PathBuf) -> Result<Self> {
        let sessions = match fs::read(&path) {
            Ok(data) => serde_json::from_slice(&data).map_err(|e| e.to_string())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e.to_string()),
        };
        Ok(Self { path, sessions })
    }

    pub fn save(&self) -> Result<()> {
        use std::os::unix::fs::OpenOptionsExt;
        use std::io::Write;
        let tmp = self.path.with_extension("tmp");
        let mut data = serde_json::to_value(&self.sessions).map_err(|e| e.to_string())?;
        for item in data.as_array_mut().unwrap() { item.as_object_mut().unwrap().remove("log"); }
        let bytes = serde_json::to_vec_pretty(&data).map_err(|e| e.to_string())?;
        fs::OpenOptions::new().create(true).truncate(true).write(true).mode(0o600).open(&tmp)
            .and_then(|mut f| f.write_all(&bytes))
            .and_then(|_| fs::rename(tmp, &self.path)).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transitions_and_storage() {
        let mut s = Session::new("test".into(), "/tmp".into(), "task".into(), Agent::Muse);
        s.change(Status::Running, None);
        s.observe("Continue? [y/n]".into());
        assert_eq!(s.attention_reason, Some(Reason::Waiting));
        s.observe("working".into());
        assert_eq!(s.status, Status::Running);
        assert_eq!(s.attention_reason, None);
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Store::load(path.clone()).unwrap();
        store.sessions.push(s);
        store.save().unwrap();
        let loaded = Store::load(path.clone()).unwrap();
        assert_eq!(loaded.sessions[0].instruction, "task");
        assert!(loaded.sessions[0].log.is_empty());
        fs::remove_file(path).unwrap();
    }
}
