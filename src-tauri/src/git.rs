use crate::{run, Result};
use std::process::Command;

fn git(path: &str, args: &[&str]) -> Result<String> {
    run(Command::new("git").arg("-C").arg(path).args(args))
}

pub fn branch(path: &str) -> Result<String> {
    git(path, &["rev-parse", "--abbrev-ref", "HEAD"])
}

pub fn create(path: &str, branch: &str, target: &str) -> Result<()> {
    git(path, &["worktree", "add", "-b", branch, target]).map(drop)
}

pub fn remove(path: &str, target: &str) -> Result<()> {
    git(path, &["worktree", "remove", target]).map(drop)
}

pub fn changes(path: &str) -> Result<usize> {
    git(path, &["status", "--porcelain", "-uall"]).map(|s| s.lines().count())
}
