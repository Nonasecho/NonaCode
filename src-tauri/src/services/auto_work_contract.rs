//! Dormant Auto Work request/audit contracts introduced in Stage A.
//!
//! These types are additive only: the production dispatcher continues to use
//! the legacy composer `modeId` until the activation gate is implemented.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::services::tool_catalog::CatalogTool;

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

/// Review depth is deliberately independent from the user's write
/// authorization.  `None` is only valid for read-only paths.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ReviewDepth {
    None,
    Light,
    Standard,
    Strict,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Judge,
    Direct,
    Plan,
    Execute,
    Review,
    Search,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OutputVisibility {
    Internal,
    Candidate,
    Public,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DecisionSource {
    Exact,
    Fallback,
    Constraint,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JudgeDecision {
    pub work_path: WorkPath,
    pub review_depth: ReviewDepth,
    pub decision_source: DecisionSource,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JudgeParseError {
    Incomplete,
    ToolCallNotAllowed,
    InvalidFormat,
    ConstraintViolation,
}

/// Parse the one-line Judge protocol.  The parser is intentionally strict:
/// only a completed, text-only response with an exact route/review pair is
/// accepted.  Auto may safely fall back to PlanOnly; an explicit Execute
/// request fails closed instead of silently changing intent.
pub fn parse_judge_output(
    output: &str,
    completed: bool,
    truncated: bool,
    has_tool_calls: bool,
    constraint: TaskConstraint,
) -> Result<JudgeDecision, JudgeParseError> {
    if !completed || truncated {
        return Err(JudgeParseError::Incomplete);
    }
    if has_tool_calls {
        return Err(JudgeParseError::ToolCallNotAllowed);
    }
    if output.trim().is_empty() {
        return Err(JudgeParseError::Incomplete);
    }

    let parsed = match output.trim() {
        "ROUTE: direct; REVIEW: none" => Some((WorkPath::Direct, ReviewDepth::None)),
        "ROUTE: plan_only; REVIEW: none" => Some((WorkPath::PlanOnly, ReviewDepth::None)),
        "ROUTE: execute_direct; REVIEW: light" => {
            Some((WorkPath::ExecuteDirect, ReviewDepth::Light))
        }
        "ROUTE: execute_direct; REVIEW: standard" => {
            Some((WorkPath::ExecuteDirect, ReviewDepth::Standard))
        }
        "ROUTE: execute_direct; REVIEW: strict" => {
            Some((WorkPath::ExecuteDirect, ReviewDepth::Strict))
        }
        "ROUTE: plan_execute; REVIEW: standard" => {
            Some((WorkPath::PlanExecute, ReviewDepth::Standard))
        }
        "ROUTE: plan_execute; REVIEW: strict" => {
            Some((WorkPath::PlanExecute, ReviewDepth::Strict))
        }
        _ => None,
    };

    let Some((work_path, mut review_depth)) = parsed else {
        return if constraint.requested_action == RequestedAction::Auto {
            Ok(JudgeDecision {
                work_path: WorkPath::PlanOnly,
                review_depth: ReviewDepth::None,
                decision_source: DecisionSource::Fallback,
            })
        } else {
            Err(JudgeParseError::InvalidFormat)
        };
    };

    let allowed = match constraint.requested_action {
        RequestedAction::Auto => true,
        RequestedAction::Answer => work_path == WorkPath::Direct,
        RequestedAction::Plan => work_path == WorkPath::PlanOnly,
        RequestedAction::Execute => {
            matches!(work_path, WorkPath::ExecuteDirect | WorkPath::PlanExecute)
        }
    };
    if !allowed {
        return Err(JudgeParseError::ConstraintViolation);
    }
    if constraint.review_policy == ReviewPolicy::Strict
        && matches!(work_path, WorkPath::ExecuteDirect | WorkPath::PlanExecute)
    {
        review_depth = ReviewDepth::Strict;
    }
    Ok(JudgeDecision {
        work_path,
        review_depth,
        decision_source: DecisionSource::Exact,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReviewVerdict {
    Pass,
    Fail { findings: Vec<String> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewParseError {
    Incomplete,
    ToolCallNotAllowed,
    InvalidFormat,
}

/// Parse the strict Review protocol.  A PASS must be the complete response;
/// FAIL requires at least one non-empty finding after its first line.
pub fn parse_review_output(
    output: &str,
    completed: bool,
    truncated: bool,
    has_tool_calls: bool,
) -> Result<ReviewVerdict, ReviewParseError> {
    if !completed || truncated || output.trim().is_empty() {
        return Err(ReviewParseError::Incomplete);
    }
    if has_tool_calls {
        return Err(ReviewParseError::ToolCallNotAllowed);
    }
    let trimmed = output.trim();
    if trimmed == "REVIEW: PASS" {
        return Ok(ReviewVerdict::Pass);
    }
    let mut lines = trimmed.lines();
    if lines.next() != Some("REVIEW: FAIL") {
        return Err(ReviewParseError::InvalidFormat);
    }
    let findings: Vec<String> = lines
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToOwned::to_owned)
        .collect();
    if findings.is_empty() {
        return Err(ReviewParseError::InvalidFormat);
    }
    Ok(ReviewVerdict::Fail { findings })
}

pub const MAX_PROVIDER_CALLS_PER_RUN: u32 = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallBudgetError {
    Exhausted,
}

/// Run-wide logical provider call budget. Transport retries do not acquire a
/// new slot; the orchestrator calls `try_acquire` once per logical call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CallBudget {
    limit: u32,
    used: u32,
}

impl Default for CallBudget {
    fn default() -> Self {
        Self::new(MAX_PROVIDER_CALLS_PER_RUN)
    }
}

impl CallBudget {
    pub const fn new(limit: u32) -> Self {
        Self { limit, used: 0 }
    }

    pub const fn used(self) -> u32 {
        self.used
    }

    pub const fn remaining(self) -> u32 {
        self.limit.saturating_sub(self.used)
    }

    pub fn try_acquire(&mut self) -> Result<(), CallBudgetError> {
        if self.used >= self.limit {
            return Err(CallBudgetError::Exhausted);
        }
        self.used += 1;
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct UsageFrame {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
}

impl UsageFrame {
    pub const fn new(input_tokens: i64, output_tokens: i64, total_tokens: i64) -> Self {
        Self {
            input_tokens,
            output_tokens,
            total_tokens,
        }
    }

    fn normalized(self) -> Self {
        let input_tokens = self.input_tokens.max(0);
        let output_tokens = self.output_tokens.max(0);
        Self {
            input_tokens,
            output_tokens,
            total_tokens: input_tokens.saturating_add(output_tokens),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RunUsageSnapshot {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
    pub elapsed_ms: u64,
}

/// Accumulates usage across phases while treating multiple usage frames in a
/// single logical call as updates: only the final frame is added at
/// `finish_call`. Calling `finish_call` twice without a new frame is a no-op.
#[derive(Debug, Clone, Default)]
pub struct RunUsageAccumulator {
    snapshot: RunUsageSnapshot,
    last_frame: Option<UsageFrame>,
}

impl RunUsageAccumulator {
    pub fn record_frame(&mut self, frame: UsageFrame) {
        self.last_frame = Some(frame.normalized());
    }

    pub fn finish_call(&mut self, elapsed_ms: u64) {
        let Some(frame) = self.last_frame.take() else {
            return;
        };
        self.snapshot.input_tokens = self
            .snapshot
            .input_tokens
            .saturating_add(frame.input_tokens);
        self.snapshot.output_tokens = self
            .snapshot
            .output_tokens
            .saturating_add(frame.output_tokens);
        self.snapshot.total_tokens = self
            .snapshot
            .total_tokens
            .saturating_add(frame.total_tokens);
        // `elapsed_ms` is measured from the attempt start, so retries and
        // later phases must never make it move backwards or double-count time.
        self.snapshot.elapsed_ms = self.snapshot.elapsed_ms.max(elapsed_ms);
    }

    pub const fn snapshot(&self) -> RunUsageSnapshot {
        self.snapshot
    }
}

/// Return the path implied by an explicit one-shot constraint without a
/// Judge call.  Execute still requires the caller to pass the write gate.
pub fn constrained_decision(constraint: TaskConstraint) -> Option<JudgeDecision> {
    let (work_path, review_depth) = match constraint.requested_action {
        RequestedAction::Answer => (WorkPath::Direct, ReviewDepth::None),
        RequestedAction::Plan => (WorkPath::PlanOnly, ReviewDepth::None),
        _ => return None,
    };
    Some(JudgeDecision {
        work_path,
        review_depth,
        decision_source: DecisionSource::Constraint,
    })
}

/// Pure phase allowlist policy.  Callers must still apply the executor gate
/// below; this function only narrows the frozen catalog visible to a phase.
pub fn phase_allows_tool(phase: Phase, safety: ToolSafety) -> bool {
    match phase {
        Phase::Execute => true,
        Phase::Direct | Phase::Plan | Phase::Review => safety == ToolSafety::ReadOnly,
        Phase::Judge | Phase::Search => false,
    }
}

pub fn phase_output_visibility(work_path: WorkPath, phase: Phase) -> OutputVisibility {
    match (work_path, phase) {
        (WorkPath::Direct, Phase::Direct) | (WorkPath::PlanOnly, Phase::Plan) => {
            OutputVisibility::Public
        }
        (_, Phase::Execute) => OutputVisibility::Candidate,
        _ => OutputVisibility::Internal,
    }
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

/// Five independent checks are represented explicitly so an omitted input
/// cannot accidentally become an allow.  This function is dormant until the
/// real Auto Work executor is activated.
pub fn authorize_tool_call(
    tool_name: &str,
    phase: Phase,
    execution_allowlist: &HashSet<String>,
    frozen_catalog: &[CatalogTool],
    latest_permission: ToolPermission,
    approved: bool,
    backend_enforced: bool,
) -> Result<(), String> {
    if !execution_allowlist.contains(tool_name) {
        return Err("tool is not in phase allowlist".into());
    }
    let Some(tool) = frozen_catalog.iter().find(|tool| tool.definition.name == tool_name) else {
        return Err("tool is not in frozen catalog".into());
    };
    if !phase_allows_tool(phase, tool.safety) {
        return Err("tool safety is not allowed in phase".into());
    }
    let effective = match (tool.permission, latest_permission) {
        (ToolPermission::Deny, _) | (_, ToolPermission::Deny) => ToolPermission::Deny,
        (ToolPermission::Unknown, _) | (_, ToolPermission::Unknown) => ToolPermission::Unknown,
        (ToolPermission::Ask, _) | (_, ToolPermission::Ask) => ToolPermission::Ask,
        _ => ToolPermission::AllowAlways,
    };
    match effective {
        ToolPermission::Deny => return Err("tool permission denied".into()),
        ToolPermission::Unknown => return Err("tool permission unavailable".into()),
        ToolPermission::Ask if !approved => return Err("tool approval required".into()),
        _ => {}
    }
    if !backend_enforced {
        return Err("backend enforcement unavailable".into());
    }
    Ok(())
}

#[cfg(test)]
mod stage_b_tests {
    use super::*;

    fn constraint(action: RequestedAction, review: ReviewPolicy) -> TaskConstraint {
        TaskConstraint { requested_action: action, review_policy: review }
    }

    #[test]
    fn judge_accepts_exact_route_and_strict_upgrades_review() {
        let result = parse_judge_output(
            "ROUTE: execute_direct; REVIEW: light",
            true,
            false,
            false,
            constraint(RequestedAction::Auto, ReviewPolicy::Strict),
        ).unwrap();
        assert_eq!(result.work_path, WorkPath::ExecuteDirect);
        assert_eq!(result.review_depth, ReviewDepth::Strict);
    }

    #[test]
    fn auto_invalid_judge_falls_back_to_plan_only() {
        let result = parse_judge_output("maybe", true, false, false, constraint(RequestedAction::Auto, ReviewPolicy::Auto)).unwrap();
        assert_eq!(result.work_path, WorkPath::PlanOnly);
        assert_eq!(result.decision_source, DecisionSource::Fallback);
    }

    #[test]
    fn execute_invalid_judge_fails_closed() {
        assert_eq!(parse_judge_output("ROUTE: direct; REVIEW: none", true, false, false, constraint(RequestedAction::Execute, ReviewPolicy::Auto)), Err(JudgeParseError::ConstraintViolation));
    }

    #[test]
    fn review_requires_exact_pass_or_nonempty_findings() {
        assert_eq!(parse_review_output("REVIEW: PASS\nextra", true, false, false), Err(ReviewParseError::InvalidFormat));
        assert_eq!(parse_review_output("REVIEW: FAIL", true, false, false), Err(ReviewParseError::InvalidFormat));
        assert_eq!(parse_review_output("REVIEW: FAIL\n- file.rs:1 — bug", true, false, false), Ok(ReviewVerdict::Fail { findings: vec!["- file.rs:1 — bug".into()] }));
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
        assert_eq!(usage.snapshot(), RunUsageSnapshot {
            input_tokens: 5,
            output_tokens: 7,
                total_tokens: 12,
                elapsed_ms: 10,
        });
    }
}
