use std::{collections::BTreeMap, io::ErrorKind};

use anyhow::Error;
use serde::Serialize;

use crate::services::error::ServiceError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CommandErrorCode {
    ValidationError,
    NotFound,
    Conflict,
    PermissionDenied,
    IoError,
    /// An external dependency or environment is unavailable (e.g. the `git`
    /// binary missing, or a remote operation returned a non-zero status).
    Unavailable,
    UnknownError,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    code: CommandErrorCode,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    context: Option<BTreeMap<String, String>>,
}

pub type CommandResult<T> = Result<T, CommandError>;

impl CommandError {
    pub fn validation(operation: &'static str, field: &'static str) -> Self {
        Self::with_context(
            CommandErrorCode::ValidationError,
            "Command input is invalid",
            [("operation", operation), ("field", field)],
        )
    }

    pub fn not_found(operation: &'static str, resource: &'static str) -> Self {
        Self::with_context(
            CommandErrorCode::NotFound,
            "Requested resource was not found",
            [("operation", operation), ("resource", resource)],
        )
    }

    pub fn conflict(operation: &'static str, resource: &'static str) -> Self {
        Self::with_context(
            CommandErrorCode::Conflict,
            "Command conflicts with current application state",
            [("operation", operation), ("resource", resource)],
        )
    }

    pub fn unavailable(operation: &'static str, resource: &'static str) -> Self {
        Self::with_context(
            CommandErrorCode::Unavailable,
            "Requested operation is unavailable",
            [("operation", operation), ("resource", resource)],
        )
    }

    pub fn permission_denied(operation: &'static str) -> Self {
        Self::with_context(
            CommandErrorCode::PermissionDenied,
            "Command was denied by the operating system",
            [("operation", operation)],
        )
    }

    pub fn io(operation: &'static str) -> Self {
        Self::with_context(
            CommandErrorCode::IoError,
            "Command could not complete an I/O operation",
            [("operation", operation)],
        )
    }

    pub fn internal(operation: &'static str) -> Self {
        Self::with_context(
            CommandErrorCode::UnknownError,
            "Command failed",
            [("operation", operation)],
        )
    }

    pub fn from_anyhow(operation: &'static str, error: Error) -> Self {
        let command_error = Self::classify(operation, &error);
        // Only code-owned values: no error chain text, message, path, or payload.
        tracing::warn!(
            target: "command",
            operation,
            code = ?command_error.code,
            status = "failed",
        );
        command_error
    }

    fn classify(operation: &'static str, error: &Error) -> Self {
        if let Some(service_error) = error
            .chain()
            .find_map(|cause| cause.downcast_ref::<ServiceError>())
        {
            return match service_error {
                ServiceError::Validation { field, .. } => Self::validation(operation, field),
                ServiceError::NotFound { resource, .. } => Self::not_found(operation, resource),
                ServiceError::Conflict { resource, .. } => Self::conflict(operation, resource),
                ServiceError::Unavailable { resource, .. } => {
                    Self::unavailable(operation, resource)
                }
            };
        }

        if let Some(io_error) = error
            .chain()
            .find_map(|cause| cause.downcast_ref::<std::io::Error>())
        {
            return if io_error.kind() == ErrorKind::PermissionDenied {
                Self::permission_denied(operation)
            } else {
                Self::io(operation)
            };
        }

        if error
            .chain()
            .any(|cause| cause.downcast_ref::<rusqlite::Error>().is_some())
        {
            return Self::io(operation);
        }

        Self::internal(operation)
    }

    fn with_context<const N: usize>(
        code: CommandErrorCode,
        message: &'static str,
        entries: [(&'static str, &'static str); N],
    ) -> Self {
        Self {
            code,
            message: message.to_owned(),
            context: Some(
                entries
                    .into_iter()
                    .map(|(key, value)| (key.to_owned(), value.to_owned()))
                    .collect(),
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Error as IoError, ErrorKind};

    use anyhow::anyhow;
    use serde_json::{json, to_value};

    use super::{CommandError, CommandErrorCode};

    #[test]
    fn serializes_the_stable_error_envelope() {
        let cases = [
            (
                CommandError::validation("save_example", "name"),
                "VALIDATION_ERROR",
            ),
            (
                CommandError::not_found("load_example", "example"),
                "NOT_FOUND",
            ),
            (
                CommandError::conflict("save_example", "example"),
                "CONFLICT",
            ),
            (
                CommandError::permission_denied("save_example"),
                "PERMISSION_DENIED",
            ),
            (CommandError::io("save_example"), "IO_ERROR"),
            (CommandError::internal("save_example"), "UNKNOWN_ERROR"),
        ];

        for (error, code) in cases {
            let value = to_value(error).expect("command error should serialize");
            assert_eq!(value["code"], code);
            assert!(value["message"].is_string());
            assert!(value["context"]["operation"].is_string());
        }

        assert_eq!(
            to_value(CommandError::validation("save_example", "name"))
                .expect("command error should serialize"),
            json!({
                "code": "VALIDATION_ERROR",
                "message": "Command input is invalid",
                "context": { "field": "name", "operation": "save_example" }
            })
        );
    }

    #[test]
    fn classifies_typed_system_errors_without_exposing_the_source() {
        let permission = CommandError::from_anyhow(
            "read_example",
            IoError::from(ErrorKind::PermissionDenied).into(),
        );
        let io = CommandError::from_anyhow(
            "read_example",
            IoError::from(ErrorKind::UnexpectedEof).into(),
        );
        let sqlite = CommandError::from_anyhow(
            "read_example",
            anyhow::Error::new(rusqlite::Error::InvalidQuery),
        );
        let internal =
            CommandError::from_anyhow("read_example", anyhow!("secret payload at C:/private/file"));

        assert_eq!(permission.code, CommandErrorCode::PermissionDenied);
        assert_eq!(io.code, CommandErrorCode::IoError);
        assert_eq!(sqlite.code, CommandErrorCode::IoError);
        assert_eq!(internal.code, CommandErrorCode::UnknownError);

        let serialized = to_value(internal)
            .expect("command error should serialize")
            .to_string();
        assert!(!serialized.contains("secret payload"));
        assert!(!serialized.contains("C:/private/file"));
    }

    #[test]
    fn maps_typed_service_errors_without_exposing_the_detail() {
        let cases = [
            (
                crate::services::error::ServiceError::validation(
                    "name",
                    "name contained a private value",
                ),
                CommandErrorCode::ValidationError,
            ),
            (
                crate::services::error::ServiceError::not_found(
                    "example",
                    "private example id was not found",
                ),
                CommandErrorCode::NotFound,
            ),
            (
                crate::services::error::ServiceError::conflict(
                    "example",
                    "private example state conflicted",
                ),
                CommandErrorCode::Conflict,
            ),
        ];

        for (source, expected_code) in cases {
            let mapped = CommandError::from_anyhow("load_example", source.into());
            assert_eq!(mapped.code, expected_code);
            let serialized = to_value(mapped)
                .expect("command error should serialize")
                .to_string();
            assert!(!serialized.contains("private"));
        }
    }
}
