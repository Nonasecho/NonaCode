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
}
