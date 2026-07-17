use std::path::{Path, PathBuf};

use serde::Serialize;

use super::{paths, schema};

#[derive(Debug, Clone, Copy, Serialize)]
pub struct MemoryLimits {
    pub max_body_bytes: usize,
    pub max_daily_body_bytes: usize,
    pub daily_near_limit_bytes: usize,
    pub max_scope_entries: usize,
    pub default_daily_retention_days: i64,
    pub recent_days_limit: usize,
}

#[derive(Debug, Clone)]
pub struct MemoryStore {
    root_dir: PathBuf,
    global_scope_dir: PathBuf,
    projects_scope_dir: PathBuf,
    limits: MemoryLimits,
}

impl MemoryStore {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            root_dir: paths::memory_root(data_dir),
            global_scope_dir: paths::global_scope_dir(data_dir),
            projects_scope_dir: paths::projects_scope_dir(data_dir),
            limits: MemoryLimits {
                max_body_bytes: schema::MAX_BODY_BYTES,
                max_daily_body_bytes: schema::MAX_DAILY_BODY_BYTES,
                daily_near_limit_bytes: schema::DAILY_NEAR_LIMIT_BYTES,
                max_scope_entries: schema::MAX_SCOPE_ENTRIES,
                default_daily_retention_days: schema::DEFAULT_DAILY_RETENTION_DAYS,
                recent_days_limit: schema::RECENT_DAYS_LIMIT,
            },
        }
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn global_scope_dir(&self) -> &Path {
        &self.global_scope_dir
    }

    pub fn projects_scope_dir(&self) -> &Path {
        &self.projects_scope_dir
    }

    pub fn limits(&self) -> MemoryLimits {
        self.limits
    }
}
