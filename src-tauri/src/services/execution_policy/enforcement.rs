//! Internal enforcement API for the Execution Policy aggregate. Not exposed
//! over IPC: high-risk consumers (file writes, process execution, network
//! access) call these evaluators before performing an operation and honor the
//! returned ruling. Every decision is audited through `tracing` with
//! code-owned values only; the evaluated path and preference never enter the
//! audit record.

use crate::services::execution_policy::{
    ExecutionIsolationModeDto, StageExecutionPolicyPreferenceDto,
};

/// Outcome of one policy evaluation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyDecision {
    Allow,
    Deny,
}

impl PolicyDecision {
    fn as_str(self) -> &'static str {
        match self {
            Self::Allow => "allow",
            Self::Deny => "deny",
        }
    }
}

/// One evaluated ruling: the decision plus a code-owned denial/allow reason.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PolicyRuling {
    pub decision: PolicyDecision,
    pub reason: &'static str,
}

const FILE_READONLY_DENY: &str = "readonly isolation denies file writes";
const FILE_ALLOWED: &str = "worktree isolation allows writes inside the allowed output paths";
const FILE_OUTSIDE_DENY: &str = "worktree isolation denies writes outside the allowed output paths";
const PROCESS_DENY: &str = "process execution is denied until the terminal gate is enabled";
const NETWORK_DENY: &str = "network access is denied until the tunnel gate is enabled";

/// File write decision for one Stage preference and one workspace-relative
/// path. Readonly always denies; worktree allows only when the path matches
/// an allowed output path (`<prefix>/**` matches everything under the prefix,
/// any other entry matches exactly).
pub fn evaluate_file_write(
    preference: &StageExecutionPolicyPreferenceDto,
    relative_path: &str,
) -> PolicyRuling {
    let ruling = if preference.mode == ExecutionIsolationModeDto::Readonly {
        PolicyRuling {
            decision: PolicyDecision::Deny,
            reason: FILE_READONLY_DENY,
        }
    } else if path_matches(relative_path, &preference.allowed_output_paths) {
        PolicyRuling {
            decision: PolicyDecision::Allow,
            reason: FILE_ALLOWED,
        }
    } else {
        PolicyRuling {
            decision: PolicyDecision::Deny,
            reason: FILE_OUTSIDE_DENY,
        }
    };
    audit("file", ruling);
    ruling
}

/// Process execution decision. Denied unconditionally until the terminal gate
/// is enabled; the preference is accepted so future gate enablement can rely
/// on one call shape.
pub fn evaluate_process(_preference: &StageExecutionPolicyPreferenceDto) -> PolicyRuling {
    let ruling = PolicyRuling {
        decision: PolicyDecision::Deny,
        reason: PROCESS_DENY,
    };
    audit("process", ruling);
    ruling
}

/// Network access decision. Denied unconditionally until the tunnel gate is
/// enabled.
pub fn evaluate_network(_preference: &StageExecutionPolicyPreferenceDto) -> PolicyRuling {
    let ruling = PolicyRuling {
        decision: PolicyDecision::Deny,
        reason: NETWORK_DENY,
    };
    audit("network", ruling);
    ruling
}

/// Emits the audit record for one ruling. Only code-owned values are
/// recorded: operation, kind, decision, and reason. The evaluated path and
/// preference stay out of the trace.
fn audit(kind: &'static str, ruling: PolicyRuling) {
    tracing::info!(
        target: "policy",
        operation = "evaluate",
        kind,
        decision = ruling.decision.as_str(),
        reason = ruling.reason,
    );
}

/// Matches one workspace-relative path against the allowed output paths.
/// `src/**` matches any path strictly under `src/`; a path without the
/// `/**` suffix must match exactly.
fn path_matches(relative_path: &str, allowed_paths: &[String]) -> bool {
    allowed_paths.iter().any(|allowed| {
        if let Some(prefix) = allowed.strip_suffix("/**") {
            !prefix.is_empty()
                && relative_path
                    .strip_prefix(prefix)
                    .is_some_and(|rest| rest.starts_with('/'))
        } else {
            allowed == relative_path
        }
    })
}

#[cfg(test)]
#[path = "enforcement_tests.rs"] mod tests; 
