use thiserror::Error;

#[derive(Debug, Error)]
pub enum ServiceError {
    #[error("{detail}")]
    Validation { field: &'static str, detail: String },
    #[error("{detail}")]
    NotFound {
        resource: &'static str,
        detail: String,
    },
    #[error("{detail}")]
    Conflict {
        resource: &'static str,
        detail: String,
    },
    /// An external dependency (e.g. the `git` binary) is unavailable or a
    /// shelled-out operation returned a non-zero status. Kept distinct so the
    /// frontend can distinguish "operation failed" from "request invalid".
    #[error("{detail}")]
    Unavailable {
        resource: &'static str,
        detail: String,
    },
}

impl ServiceError {
    pub fn validation(field: &'static str, detail: impl Into<String>) -> Self {
        Self::Validation {
            field,
            detail: detail.into(),
        }
    }

    pub fn not_found(resource: &'static str, detail: impl Into<String>) -> Self {
        Self::NotFound {
            resource,
            detail: detail.into(),
        }
    }

    pub fn conflict(resource: &'static str, detail: impl Into<String>) -> Self {
        Self::Conflict {
            resource,
            detail: detail.into(),
        }
    }

    pub fn unavailable(resource: &'static str, detail: impl Into<String>) -> Self {
        Self::Unavailable {
            resource,
            detail: detail.into(),
        }
    }
}
