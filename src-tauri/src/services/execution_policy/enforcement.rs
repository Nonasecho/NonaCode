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
mod tests {
    use super::{
        evaluate_file_write, evaluate_network, evaluate_process, PolicyDecision, PolicyRuling,
    };
    use crate::services::execution_policy::{
        ExecutionApplyPolicyDto, ExecutionIsolationModeDto, StageExecutionPolicyPreferenceDto,
    };

    fn make_preference(
        mode: ExecutionIsolationModeDto,
        apply_policy: ExecutionApplyPolicyDto,
        allowed_output_paths: &[&str],
    ) -> StageExecutionPolicyPreferenceDto {
        StageExecutionPolicyPreferenceDto {
            stage_id: "coding".to_owned(),
            mode,
            apply_policy,
            allowed_output_paths: allowed_output_paths
                .iter()
                .map(|path| (*path).to_owned())
                .collect(),
        }
    }

    fn assert_decision(ruling: PolicyRuling, expected: PolicyDecision) {
        assert_eq!(ruling.decision, expected);
        assert!(!ruling.reason.is_empty(), "reason is a code-owned constant");
    }

    #[test]
    fn readonly_denies_file_write() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(
            evaluate_file_write(&preference, "src/main.rs"),
            PolicyDecision::Deny,
        );
        // Mode is checked first: a malformed readonly preference with paths
        // still denies.
        let malformed = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &["src/**"],
        );
        assert_decision(
            evaluate_file_write(&malformed, "src/main.rs"),
            PolicyDecision::Deny,
        );
    }

    #[test]
    fn worktree_allows_matching_path() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**", "tests/**"],
        );
        assert_decision(
            evaluate_file_write(&preference, "src/main.rs"),
            PolicyDecision::Allow,
        );
        assert_decision(
            evaluate_file_write(&preference, "src/deep/nested/file.rs"),
            PolicyDecision::Allow,
        );
        assert_decision(
            evaluate_file_write(&preference, "tests/unit/a.spec.ts"),
            PolicyDecision::Allow,
        );

        // Exact (non-glob) entries match only the exact path.
        let exact = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Auto,
            &["docs/readme.md"],
        );
        assert_decision(
            evaluate_file_write(&exact, "docs/readme.md"),
            PolicyDecision::Allow,
        );
        assert_decision(
            evaluate_file_write(&exact, "docs/other.md"),
            PolicyDecision::Deny,
        );
    }

    #[test]
    fn worktree_denies_non_matching_path() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**", "tests/**"],
        );
        assert_decision(
            evaluate_file_write(&preference, "docs/readme.md"),
            PolicyDecision::Deny,
        );
        // A shared textual prefix is not a segment prefix.
        assert_decision(
            evaluate_file_write(&preference, "srca/main.rs"),
            PolicyDecision::Deny,
        );
        // The prefix directory itself is not matched by `<prefix>/**`.
        assert_decision(
            evaluate_file_write(&preference, "src"),
            PolicyDecision::Deny,
        );
        // No allowed paths at all (worktree/none): everything is denied.
        let none = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(
            evaluate_file_write(&none, "src/main.rs"),
            PolicyDecision::Deny,
        );
    }

    #[test]
    fn process_is_always_denied() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**"],
        );
        assert_decision(evaluate_process(&preference), PolicyDecision::Deny);
        let readonly = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(evaluate_process(&readonly), PolicyDecision::Deny);
    }

    #[test]
    fn network_is_always_denied() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**"],
        );
        assert_decision(evaluate_network(&preference), PolicyDecision::Deny);
        let readonly = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(evaluate_network(&readonly), PolicyDecision::Deny);
    }
}
