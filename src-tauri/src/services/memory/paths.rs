use std::path::{Path, PathBuf};

pub fn memory_root(data_dir: &Path) -> PathBuf {
    data_dir.join("memory")
}

pub fn global_scope_dir(data_dir: &Path) -> PathBuf {
    memory_root(data_dir).join("global")
}

pub fn projects_scope_dir(data_dir: &Path) -> PathBuf {
    memory_root(data_dir).join("projects")
}
