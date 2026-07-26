use std::{
    fs,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result};

use crate::services::error::ServiceError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspacePathIdentity {
    pub path: String,
    pub path_key: String,
    pub name: String,
}

pub fn validate_selected_directory(raw_path: &str) -> Result<WorkspacePathIdentity> {
    let raw_path = require_absolute_path(raw_path)?;
    let metadata = fs::metadata(&raw_path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ServiceError::not_found(
                "workspace_directory",
                format!(
                    "workspace directory is not accessible: {}",
                    raw_path.display()
                ),
            )
            .into()
        } else {
            anyhow::Error::new(error).context(format!(
                "workspace directory is not accessible: {}",
                raw_path.display()
            ))
        }
    })?;
    if !metadata.is_dir() {
        return Err(ServiceError::validation(
            "path",
            format!("workspace path is not a directory: {}", raw_path.display()),
        )
        .into());
    }

    fs::read_dir(&raw_path)
        .with_context(|| format!("workspace directory cannot be read: {}", raw_path.display()))?;
    let canonical = fs::canonicalize(&raw_path).with_context(|| {
        format!(
            "failed to canonicalize workspace path: {}",
            raw_path.display()
        )
    })?;

    identity_from_path(&canonical)
}

pub fn normalize_observed_path(raw_path: &str) -> Result<WorkspacePathIdentity> {
    let path = require_absolute_path(raw_path)?;
    if fs::metadata(&path)
        .map(|metadata| metadata.is_dir())
        .unwrap_or(false)
    {
        if let Ok(canonical) = fs::canonicalize(&path) {
            return identity_from_path(&canonical);
        }
    }
    identity_from_path(&path)
}

pub fn workspace_path_key(raw_path: &str) -> Result<String> {
    Ok(normalize_observed_path(raw_path)?.path_key)
}

fn require_absolute_path(raw_path: &str) -> Result<PathBuf> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(ServiceError::validation("path", "workspace path must not be empty").into());
    }

    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(ServiceError::validation(
            "path",
            format!("workspace path must be absolute: {trimmed}"),
        )
        .into());
    }
    Ok(path)
}

fn identity_from_path(path: &Path) -> Result<WorkspacePathIdentity> {
    let display_path = normalize_display_path(path)?;
    let path_key = platform_path_key(&display_path);
    let name = Path::new(&display_path)
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| display_path.clone());

    Ok(WorkspacePathIdentity {
        path: display_path,
        path_key,
        name,
    })
}

fn normalize_display_path(path: &Path) -> Result<String> {
    let value = path
        .to_str()
        .ok_or_else(|| ServiceError::validation("path", "workspace path must be valid UTF-8"))?;

    #[cfg(windows)]
    {
        let normalized = normalize_windows_prefix(value).replace('/', "\\");
        Ok(trim_windows_trailing_separator(normalized))
    }

    #[cfg(not(windows))]
    {
        if value == "/" {
            return Ok(value.to_owned());
        }
        Ok(value.trim_end_matches('/').to_owned())
    }
}

#[cfg(windows)]
fn normalize_windows_prefix(value: &str) -> String {
    if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    value.strip_prefix(r"\\?\").unwrap_or(value).to_owned()
}

#[cfg(windows)]
fn trim_windows_trailing_separator(mut value: String) -> String {
    while value.ends_with('\\') && !is_windows_root(&value) {
        value.pop();
    }
    value
}

#[cfg(windows)]
fn is_windows_root(value: &str) -> bool {
    let bytes = value.as_bytes();
    value == r"\"
        || (bytes.len() == 3 && bytes[1] == b':' && bytes[2] == b'\\')
        || (value.starts_with(r"\\")
            && value
                .trim_end_matches('\\')
                .split('\\')
                .filter(|part| !part.is_empty())
                .count()
                <= 2)
}

fn platform_path_key(path: &str) -> String {
    #[cfg(windows)]
    {
        path.to_lowercase()
    }

    #[cfg(not(windows))]
    {
        path.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_observed_path;
    #[cfg(windows)]
    use super::workspace_path_key;
    use crate::services::error::ServiceError;

    #[cfg(windows)]
    #[test]
    fn windows_path_variants_share_one_key() -> anyhow::Result<()> {
        let expected = workspace_path_key(r"E:\AIProject\NonaCode")?;
        assert_eq!(workspace_path_key(r"e:/aiproject/nonacode/")?, expected);
        assert_eq!(workspace_path_key(r"\\?\E:\AIProject\NonaCode")?, expected);
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn windows_drive_root_keeps_separator() -> anyhow::Result<()> {
        let identity = normalize_observed_path(r"E:\")?;
        assert_eq!(identity.path, r"E:\");
        assert_eq!(identity.path_key, r"e:\");
        Ok(())
    }

    #[test]
    fn relative_path_is_rejected() {
        let err = normalize_observed_path("relative/project")
            .expect_err("relative workspace path must fail");
        assert!(err.to_string().contains("absolute"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "path"
        ));
    }
}
