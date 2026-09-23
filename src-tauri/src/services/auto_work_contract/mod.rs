//! Live Auto Work request/audit contracts.
//!
//! Production `chat_streaming` consumes these types: a request carries either a
//! legacy composer `modeId` or an Auto Work `TaskConstraint`, and the accepted
//! constraint is what the transcript persists.
//!
//! The staged Stage B/C half of the same design — phase routing, judge/review
//! parsing, the mutation ledger, the isolation transaction and the tool
//! authorization checks — is not wired into any production path yet, so it lives
//! in `staged` and is compiled for tests only. See
//! the decision and the activation step.

use serde::{Deserialize, Serialize};

#[cfg(test)]
mod staged;
#[cfg(test)]
pub use staged::*;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RequestedAction {
    Auto,
    Answer,
    Plan,
    Execute,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ReviewPolicy {
    Auto,
    Strict,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskConstraint {
    pub requested_action: RequestedAction,
    pub review_policy: ReviewPolicy,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum WriteAuthorization {
    NotGranted,
    ExplicitCommand,
    ConfirmedAtGate,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum WorkPath {
    Direct,
    PlanOnly,
    ExecuteDirect,
    PlanExecute,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcceptedTaskConstraint {
    pub requested_action: RequestedAction,
    pub review_policy: ReviewPolicy,
    pub write_authorization: WriteAuthorization,
}


#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ToolSafety {
    ReadOnly,
    Mutating,
    Unknown,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ToolPermission {
    Ask,
    AllowAlways,
    Deny,
    Unknown,
}

impl ToolPermission {
    pub fn from_wire(value: Option<&str>) -> Self {
        match value {
            Some("ask") => Self::Ask,
            Some("allow-always") => Self::AllowAlways,
            Some("deny") => Self::Deny,
            _ => Self::Unknown,
        }
    }
}


#[cfg(test)]
mod stage_b_tests {
    use std::collections::HashSet;

    use crate::services::tool_catalog::CatalogTool;

    use super::*;

    fn constraint(action: RequestedAction, review: ReviewPolicy) -> TaskConstraint {
        TaskConstraint { requested_action: action, review_policy: review }
    }

    #[test]
    fn judge_accepts_exact_route_and_strict_upgrades_review() {
        let result = parse_judge_output(
            "ROUTE: execute_direct; REVIEW: light",
            JudgeTerminal::Completed,
            false,
            constraint(RequestedAction::Auto, ReviewPolicy::Strict),
        ).unwrap();
        assert_eq!(result.work_path, WorkPath::ExecuteDirect);
        assert_eq!(result.review_depth, ReviewDepth::Strict);
    }

    #[test]
    fn auto_invalid_judge_falls_back_to_plan_only() {
        let result = parse_judge_output("maybe", JudgeTerminal::Completed, false, constraint(RequestedAction::Auto, ReviewPolicy::Auto)).unwrap();
        assert_eq!(result.work_path, WorkPath::PlanOnly);
        assert_eq!(result.decision_source, DecisionSource::Fallback);
    }

    #[test]
    fn execute_invalid_judge_fails_closed() {
        assert_eq!(parse_judge_output("ROUTE: direct; REVIEW: none", JudgeTerminal::Completed, false, constraint(RequestedAction::Execute, ReviewPolicy::Auto)), Err(JudgeParseError::ConstraintViolation));
    }

    #[test]
    fn review_requires_exact_pass_or_nonempty_findings() {
        assert_eq!(parse_review_output("REVIEW: PASS\nextra", ReviewTerminal::Completed, false), Err(ReviewParseError::InvalidFormat));
        assert_eq!(parse_review_output("REVIEW: FAIL", ReviewTerminal::Completed, false), Err(ReviewParseError::InvalidFormat));
        assert_eq!(parse_review_output("REVIEW: FAIL\n- file.rs:1 — bug", ReviewTerminal::Completed, false), Ok(ReviewVerdict::Fail { findings: vec!["- file.rs:1 — bug".into()] }));
    }

    #[test]
    fn authorization_is_fail_closed_for_unknown_permission_and_missing_approval() {
        let tool = CatalogTool::test("terminal.exec", ToolSafety::Unknown, ToolPermission::AllowAlways);
        let allowlist = HashSet::from(["terminal.exec".to_string()]);
        assert!(authorize_tool_call("terminal.exec", Phase::Execute, &allowlist, &[tool], ToolPermission::Unknown, true, true).is_err());
        let readonly = CatalogTool::test("workspace.inspect", ToolSafety::ReadOnly, ToolPermission::Ask);
        assert!(authorize_tool_call("workspace.inspect", Phase::Direct, &HashSet::from(["workspace.inspect".to_string()]), &[readonly], ToolPermission::Ask, false, true).is_err());
    }

    #[test]
    fn call_budget_counts_logical_calls_and_rejects_the_65th() {
        let mut budget = CallBudget::default();
        for _ in 0..MAX_PROVIDER_CALLS_PER_RUN {
            assert!(budget.try_acquire().is_ok());
        }
        assert_eq!(budget.used(), 64);
        assert_eq!(budget.remaining(), 0);
        assert_eq!(budget.try_acquire(), Err(CallBudgetError::Exhausted));
    }

    #[test]
    fn usage_accumulator_uses_last_frame_once_per_call() {
        let mut usage = RunUsageAccumulator::default();
        usage.record_frame(UsageFrame::new(2, 3, 5));
        usage.record_frame(UsageFrame::new(4, 6, 10));
        usage.finish_call(7);
        usage.finish_call(99);
        usage.record_frame(UsageFrame::new(1, 1, 99));
        usage.finish_call(10);
        assert_eq!(
            usage.snapshot(),
            RunUsageSnapshot {
                input_tokens: 5,
                output_tokens: 7,
                total_tokens: 12,
                elapsed_ms: 10,
            }
        );
    }

    #[test]
    fn plan_visibility_is_public_only_for_plan_only_path() {
        assert_eq!(
            phase_output_visibility(WorkPath::PlanOnly, Phase::Plan),
            OutputVisibility::Public
        );
        assert_eq!(
            phase_output_visibility(WorkPath::PlanExecute, Phase::Plan),
            OutputVisibility::Internal
        );
    }

    #[test]
    fn required_phases_match_each_work_path() {
        assert_eq!(required_phases(WorkPath::Direct), &[Phase::Judge, Phase::Direct]);
        assert_eq!(required_phases(WorkPath::PlanOnly), &[Phase::Judge, Phase::Plan]);
        assert_eq!(
            required_phases(WorkPath::ExecuteDirect),
            &[Phase::Judge, Phase::Execute, Phase::Review]
        );
        assert_eq!(
            required_phases(WorkPath::PlanExecute),
            &[Phase::Judge, Phase::Plan, Phase::Execute, Phase::Review]
        );
    }

    #[test]
    fn isolation_commits_only_after_pass_without_workspace_drift() {
        let mut tx = IsolationTransaction::begin("/workspace", 7);
        tx.record_mutation(MutationLedgerEntry {
            id: "m1".into(),
            phase: Phase::Execute,
            tool_name: "filesystem.write".into(),
            relative_path: "src/lib.rs".into(),
            kind: MutationKind::Modify,
            before_digest: Some("a".into()),
            after_digest: Some("b".into()),
            timestamp: "now".into(),
        })
        .unwrap();
        tx.finalize_diff(8, vec!["src/lib.rs".into()], "digest")
            .unwrap();
        assert_eq!(
            tx.commit_if_unchanged(7, true),
            IsolationCommitOutcome::Committed
        );
        assert_eq!(tx.ledger.status, MutationLedgerStatus::Committed);

        let mut drifted = IsolationTransaction::begin("/workspace", 7);
        drifted.finalize_diff(8, vec![], "digest").unwrap();
        assert_eq!(
            drifted.commit_if_unchanged(8, true),
            IsolationCommitOutcome::Conflict
        );

        let mut rejected = IsolationTransaction::begin("/workspace", 7);
        rejected.finalize_diff(7, vec![], "digest").unwrap();
        assert_eq!(
            rejected.commit_if_unchanged(7, false),
            IsolationCommitOutcome::Discarded
        );
    }

    #[test]
    fn isolation_rejects_absolute_and_parent_paths() {
        let mut tx = IsolationTransaction::begin("/workspace", 1);
        let entry = |path: &str| MutationLedgerEntry {
            id: "m".into(),
            phase: Phase::Execute,
            tool_name: "filesystem.write".into(),
            relative_path: path.into(),
            kind: MutationKind::Create,
            before_digest: None,
            after_digest: None,
            timestamp: "now".into(),
        };
        assert!(tx.record_mutation(entry("/tmp/out")).is_err());
        assert!(tx.record_mutation(entry("../out")).is_err());
    }
}
