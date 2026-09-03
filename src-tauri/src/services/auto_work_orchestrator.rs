//! Dormant Stage C Auto Work pipeline.
//!
//! This module is deliberately a test-entry integration seam.  Production
//! chat streaming still uses the legacy dispatcher in `chat_streaming` until
//! the Stage D capability handshake is enabled.  The runner abstraction keeps
//! provider transport out of the state machine while exercising the same
//! contracts that the eventual async `invoke_phase` adapter must obey.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::auto_work_contract::{
    authorize_tool_call, constrained_decision, parse_judge_output, parse_review_output,
    phase_allows_tool, phase_output_visibility, required_phases, CallBudget, DecisionSource,
    DiffArtifact, IsolationCommitOutcome, IsolationTransaction, JudgeTerminal, OutputVisibility,
    Phase, PhaseToolPolicy, ReviewDepth, ReviewPolicy, ReviewTerminal, ReviewVerdict, RouteSource,
    RunUsageAccumulator, RunUsageSnapshot, TaskConstraint, ToolPermission, UsageFrame, WorkPath,
    WriteAuthorization,
};
use super::tool_catalog::CatalogTool;

/// A route view containing only the model identity needed by the dormant
/// orchestrator.  Decrypted credentials never cross this boundary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhaseRoute {
    pub model_id: String,
    pub source: RouteSource,
}

/// Frozen route/tool view for one test attempt.  A future adapter can derive
/// this from `PipelineSnapshot` after resolving real provider routes.
#[derive(Debug, Clone, Default)]
pub struct RoutePlan {
    pub start_model_id: String,
    routes: HashMap<Phase, PhaseRoute>,
    phase_tools: HashMap<Phase, PhaseToolPolicy>,
    /// Code-owned approval state for this test attempt.  Real adapters must
    /// populate this from the one-shot approval gate immediately before a
    /// mutating/ask tool call.
    approved_tools: HashSet<String>,
    /// Whether the backend sandbox/enforcement capability is available for
    /// this attempt.  Keep the default fail-closed; `single_model` enables it
    /// for the deterministic dormant fixture runner.
    backend_enforced: bool,
    latest_permissions: HashMap<String, ToolPermission>,
}

impl RoutePlan {
    pub fn single_model(model_id: impl Into<String>) -> Self {
        let mut phase_tools = HashMap::new();
        for phase in [
            Phase::Judge,
            Phase::Direct,
            Phase::Plan,
            Phase::Execute,
            Phase::Review,
        ] {
            phase_tools.insert(
                phase,
                PhaseToolPolicy {
                    tools: Vec::new(),
                    execution_allowlist: HashSet::new(),
                },
            );
        }
        Self {
            start_model_id: model_id.into(),
            phase_tools,
            backend_enforced: true,
            ..Self::default()
        }
    }

    pub fn with_override(mut self, phase: Phase, model_id: impl Into<String>) -> Self {
        self.routes.insert(
            phase,
            PhaseRoute {
                model_id: model_id.into(),
                source: RouteSource::ExplicitRole,
            },
        );
        self
    }

    pub fn with_tools(mut self, phase: Phase, policy: PhaseToolPolicy) -> Self {
        self.phase_tools.insert(phase, policy);
        self
    }

    pub fn with_tool_approval(mut self, tool_name: impl Into<String>) -> Self {
        self.approved_tools.insert(tool_name.into());
        self
    }

    pub fn with_latest_permission(
        mut self,
        tool_name: impl Into<String>,
        permission: ToolPermission,
    ) -> Self {
        self.latest_permissions.insert(tool_name.into(), permission);
        self
    }

    pub fn with_backend_enforcement(mut self, enforced: bool) -> Self {
        self.backend_enforced = enforced;
        self
    }

    fn route_for(&self, phase: Phase) -> Result<PhaseRoute, PipelineError> {
        if let Some(route) = self.routes.get(&phase) {
            if route.model_id.is_empty() {
                return Err(PipelineError::RouteUnavailable { phase });
            }
            return Ok(route.clone());
        }
        if self.start_model_id.is_empty() {
            return Err(PipelineError::RouteUnavailable { phase });
        }
        Ok(PhaseRoute {
            model_id: self.start_model_id.clone(),
            source: RouteSource::InheritedStart,
        })
    }

    fn policy_for(&self, phase: Phase) -> PhaseToolPolicy {
        self.phase_tools
            .get(&phase)
            .cloned()
            .unwrap_or(PhaseToolPolicy {
                tools: Vec::new(),
                execution_allowlist: HashSet::new(),
            })
    }
}

/// One frozen phase call.  The runner must not change route, tools or
/// visibility while handling a call, including during tool continuation.
#[derive(Debug, Clone)]
pub struct PhaseCallSpec {
    pub phase: Phase,
    pub route: PhaseRoute,
    pub tools: Vec<CatalogTool>,
    pub execution_allowlist: HashSet<String>,
    pub visibility: OutputVisibility,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PhaseInput {
    User,
    Plan {
        artifact: String,
    },
    Candidate {
        candidate: String,
        diff: DiffArtifact,
        plan: Option<String>,
        feedback: Vec<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PhaseTerminal {
    Completed,
    Truncated,
    Cancelled,
    ProviderError,
}

/// Result returned by a deterministic test runner (or by the future provider
/// adapter after its tool loop). `tool_calls` must be empty for a terminal
/// result; a non-empty value is treated as an invalid/incomplete phase.
#[derive(Debug, Clone)]
pub struct PhaseResult {
    pub terminal: PhaseTerminal,
    pub text: String,
    pub tool_calls: Vec<String>,
    pub usage: Option<UsageFrame>,
    pub mutations: Vec<super::auto_work_contract::MutationLedgerEntry>,
    pub result_revision: i64,
    pub changed_paths: Vec<String>,
    pub patch_digest: String,
}

impl PhaseResult {
    pub fn text(text: impl Into<String>) -> Self {
        Self {
            terminal: PhaseTerminal::Completed,
            text: text.into(),
            tool_calls: Vec::new(),
            usage: None,
            mutations: Vec::new(),
            result_revision: 0,
            changed_paths: Vec::new(),
            patch_digest: "no-diff".into(),
        }
    }

    pub fn failed(terminal: PhaseTerminal) -> Self {
        Self {
            terminal,
            ..Self::text("")
        }
    }
}

/// Synchronous on purpose: this is a pure test-entry state machine.  The
/// production adapter can implement the same trait by driving its async
/// `ProviderApis::stream` from the supervised task and returning one result
/// per logical provider call.
pub trait PhaseRunner {
    fn invoke(&mut self, spec: &PhaseCallSpec, input: PhaseInput) -> PhaseResult;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunStatus {
    Completed,
    Failed,
    Stopped,
    Conflict,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PhaseLogEntry {
    pub phase: Phase,
    pub model_id: String,
    pub route_source: String,
    pub status: String,
    pub visibility: OutputVisibility,
    pub usage: Option<UsageFrameDto>,
    pub work_path: Option<WorkPath>,
    pub review_depth: Option<ReviewDepth>,
    pub decision_source: Option<DecisionSource>,
}

/// Serializable usage shape for the test-entry phase log.  It mirrors the
/// persisted assistant usage fields without exposing provider credentials.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UsageFrameDto {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
}

impl From<UsageFrame> for UsageFrameDto {
    fn from(value: UsageFrame) -> Self {
        Self {
            input_tokens: value.input_tokens,
            output_tokens: value.output_tokens,
            total_tokens: value.total_tokens,
        }
    }
}

#[derive(Debug, Clone)]
pub struct AutoWorkRequest {
    pub constraint: TaskConstraint,
    pub write_authorization: WriteAuthorization,
    pub baseline_revision: i64,
    pub current_workspace_revision: i64,
    /// Code-owned result of the one-time write gate.  It is ignored for
    /// read-only paths and for `/execute`'s explicit authorization.
    pub write_gate_approved: bool,
}

impl AutoWorkRequest {
    pub fn auto() -> Self {
        Self {
            constraint: TaskConstraint {
                requested_action: super::auto_work_contract::RequestedAction::Auto,
                review_policy: ReviewPolicy::Auto,
            },
            write_authorization: WriteAuthorization::NotGranted,
            baseline_revision: 0,
            current_workspace_revision: 0,
            write_gate_approved: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct AutoWorkResult {
    pub status: RunStatus,
    pub work_path: Option<WorkPath>,
    pub review_depth: ReviewDepth,
    pub decision_source: Option<DecisionSource>,
    /// Only public sink output is returned. Internal plan/candidate text is
    /// withheld unless the candidate passes review.
    pub published_content: Option<String>,
    pub phase_log: Vec<PhaseLogEntry>,
    pub usage: RunUsageSnapshot,
    pub review_cycles: u8,
    pub warning: Option<String>,
}

impl AutoWorkResult {
    fn failed(
        warning: impl Into<String>,
        usage: RunUsageSnapshot,
        log: Vec<PhaseLogEntry>,
    ) -> Self {
        Self {
            status: RunStatus::Failed,
            work_path: None,
            review_depth: ReviewDepth::None,
            decision_source: None,
            published_content: None,
            phase_log: log,
            usage,
            review_cycles: 0,
            warning: Some(warning.into()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PipelineError {
    RouteUnavailable { phase: Phase },
    ToolPolicyInvalid { phase: Phase },
    InvalidPhaseResult { phase: Phase },
    WriteAuthorizationRequired,
    ProviderCallBudgetExhausted,
    ToolCallRejected { phase: Phase, tool_name: String },
}

/// Run the four Auto Work paths against a frozen route plan.
pub fn run_auto_work<R: PhaseRunner>(
    request: AutoWorkRequest,
    routes: &RoutePlan,
    runner: &mut R,
) -> AutoWorkResult {
    let mut budget = CallBudget::default();
    let mut usage = RunUsageAccumulator::default();
    let mut log = Vec::new();

    let decision = if let Some(decision) = constrained_decision(request.constraint) {
        decision
    } else {
        let result = match invoke_phase(
            Phase::Judge,
            WorkPath::Direct,
            ReviewDepth::None,
            None,
            PhaseInput::User,
            routes,
            runner,
            &mut budget,
            &mut usage,
            &mut log,
        ) {
            Ok(result) => result,
            Err(error) => {
                return AutoWorkResult::failed(error_message(&error), usage.snapshot(), log)
            }
        };
        match parse_judge_output(
            &result.text,
            terminal_to_judge(result.terminal),
            !result.tool_calls.is_empty(),
            request.constraint,
        ) {
            Ok(decision) => decision,
            Err(error)
                if request.constraint.requested_action
                    == super::auto_work_contract::RequestedAction::Auto
                    && matches!(
                        error,
                        super::auto_work_contract::JudgeParseError::InvalidFormat
                    ) =>
            {
                super::auto_work_contract::JudgeDecision {
                    work_path: WorkPath::PlanOnly,
                    review_depth: ReviewDepth::None,
                    decision_source: DecisionSource::Fallback,
                }
            }
            Err(error) => {
                return AutoWorkResult::failed(
                    format!("judge failed: {error:?}"),
                    usage.snapshot(),
                    log,
                )
            }
        }
    };

    for entry in &mut log {
        entry.work_path = Some(decision.work_path);
        entry.review_depth = Some(decision.review_depth);
        entry.decision_source = Some(decision.decision_source);
    }

    if let Err(error) = validate_path(routes, decision.work_path) {
        return AutoWorkResult::failed(error_message(&error), usage.snapshot(), log);
    }

    let mut result = AutoWorkResult {
        status: RunStatus::Completed,
        work_path: Some(decision.work_path),
        review_depth: decision.review_depth,
        decision_source: Some(decision.decision_source),
        published_content: None,
        phase_log: log,
        usage: usage.snapshot(),
        review_cycles: 0,
        warning: None,
    };

    match decision.work_path {
        WorkPath::Direct => {
            let phase = match invoke_phase(
                Phase::Direct,
                decision.work_path,
                decision.review_depth,
                Some(decision.decision_source),
                PhaseInput::User,
                routes,
                runner,
                &mut budget,
                &mut usage,
                &mut result.phase_log,
            ) {
                Ok(phase) => phase,
                Err(error) => {
                    return AutoWorkResult::failed(
                        error_message(&error),
                        usage.snapshot(),
                        result.phase_log,
                    )
                }
            };
            if !valid_text_terminal(&phase) {
                return AutoWorkResult::failed(
                    "direct phase did not reach a text-only terminal",
                    usage.snapshot(),
                    result.phase_log,
                );
            }
            result.published_content = Some(phase.text);
        }
        WorkPath::PlanOnly => {
            let phase = match invoke_phase(
                Phase::Plan,
                decision.work_path,
                decision.review_depth,
                Some(decision.decision_source),
                PhaseInput::User,
                routes,
                runner,
                &mut budget,
                &mut usage,
                &mut result.phase_log,
            ) {
                Ok(phase) => phase,
                Err(error) => {
                    return AutoWorkResult::failed(
                        error_message(&error),
                        usage.snapshot(),
                        result.phase_log,
                    )
                }
            };
            if !valid_text_terminal(&phase) {
                return AutoWorkResult::failed(
                    "plan phase did not reach a text-only terminal",
                    usage.snapshot(),
                    result.phase_log,
                );
            }
            result.published_content = Some(phase.text);
        }
        WorkPath::ExecuteDirect | WorkPath::PlanExecute => {
            let plan = if decision.work_path == WorkPath::PlanExecute {
                let phase = match invoke_phase(
                    Phase::Plan,
                    decision.work_path,
                    decision.review_depth,
                    Some(decision.decision_source),
                    PhaseInput::User,
                    routes,
                    runner,
                    &mut budget,
                    &mut usage,
                    &mut result.phase_log,
                ) {
                    Ok(phase) => phase,
                    Err(error) => {
                        return AutoWorkResult::failed(
                            error_message(&error),
                            usage.snapshot(),
                            result.phase_log,
                        )
                    }
                };
                if !valid_text_terminal(&phase) {
                    return AutoWorkResult::failed(
                        "plan phase did not reach a text-only terminal",
                        usage.snapshot(),
                        result.phase_log,
                    );
                }
                Some(phase.text)
            } else {
                None
            };

            // PlanExecute intentionally reaches the code-owned write gate
            // after its hidden plan has completed. ExecuteDirect reaches the
            // same gate immediately after Judge.
            if request.constraint.requested_action
                == super::auto_work_contract::RequestedAction::Execute
                && request.write_authorization == WriteAuthorization::NotGranted
            {
                return AutoWorkResult::failed(
                    "execute requires explicit write authorization",
                    usage.snapshot(),
                    result.phase_log,
                );
            }
            if request.write_authorization == WriteAuthorization::NotGranted
                && !request.write_gate_approved
            {
                return AutoWorkResult {
                    status: RunStatus::Stopped,
                    warning: Some("write authorization was not granted".into()),
                    usage: usage.snapshot(),
                    ..result
                };
            }

            let mut feedback = Vec::new();
            for cycle in 1..=3u8 {
                let mut transaction =
                    IsolationTransaction::begin("test-entry", request.baseline_revision);
                let execute_input = if feedback.is_empty() {
                    plan.as_ref()
                        .map_or(PhaseInput::User, |artifact| PhaseInput::Plan {
                            artifact: artifact.clone(),
                        })
                } else {
                    PhaseInput::Candidate {
                        candidate: String::new(),
                        diff: DiffArtifact {
                            baseline_revision: request.baseline_revision,
                            result_revision: request.baseline_revision,
                            changed_paths: Vec::new(),
                            patch_digest: "repair".into(),
                        },
                        plan: plan.clone(),
                        feedback: feedback.clone(),
                    }
                };
                let execute = match invoke_phase(
                    Phase::Execute,
                    decision.work_path,
                    decision.review_depth,
                    Some(decision.decision_source),
                    execute_input,
                    routes,
                    runner,
                    &mut budget,
                    &mut usage,
                    &mut result.phase_log,
                ) {
                    Ok(phase) => phase,
                    Err(error) => {
                        transaction.discard();
                        return AutoWorkResult::failed(
                            error_message(&error),
                            usage.snapshot(),
                            result.phase_log,
                        );
                    }
                };
                if !valid_text_terminal(&execute) {
                    transaction.discard();
                    return AutoWorkResult::failed(
                        "execute phase did not reach a text-only terminal",
                        usage.snapshot(),
                        result.phase_log,
                    );
                }
                for mutation in execute.mutations.clone() {
                    if let Err(error) = transaction.record_mutation(mutation) {
                        transaction.discard();
                        return AutoWorkResult::failed(error, usage.snapshot(), result.phase_log);
                    }
                }
                if execute.patch_digest.is_empty() {
                    transaction.discard();
                    return AutoWorkResult::failed(
                        "execute produced no diff digest",
                        usage.snapshot(),
                        result.phase_log,
                    );
                }
                if let Err(error) = transaction.finalize_diff(
                    execute.result_revision,
                    execute.changed_paths.clone(),
                    execute.patch_digest.clone(),
                ) {
                    transaction.discard();
                    return AutoWorkResult::failed(error, usage.snapshot(), result.phase_log);
                }
                let diff = transaction
                    .diff_artifact
                    .clone()
                    .expect("prepared transaction has diff");
                let review = match invoke_phase(
                    Phase::Review,
                    decision.work_path,
                    decision.review_depth,
                    Some(decision.decision_source),
                    PhaseInput::Candidate {
                        candidate: execute.text.clone(),
                        diff,
                        plan: plan.clone(),
                        feedback: feedback.clone(),
                    },
                    routes,
                    runner,
                    &mut budget,
                    &mut usage,
                    &mut result.phase_log,
                ) {
                    Ok(phase) => phase,
                    Err(error) => {
                        transaction.discard();
                        return AutoWorkResult::failed(
                            error_message(&error),
                            usage.snapshot(),
                            result.phase_log,
                        );
                    }
                };
                let verdict = match parse_review_output(
                    &review.text,
                    terminal_to_review(review.terminal),
                    !review.tool_calls.is_empty(),
                ) {
                    Ok(verdict) => verdict,
                    Err(error) => {
                        transaction.discard();
                        return AutoWorkResult::failed(
                            format!("review failed: {error:?}"),
                            usage.snapshot(),
                            result.phase_log,
                        );
                    }
                };
                match verdict {
                    ReviewVerdict::Pass => match transaction
                        .commit_if_unchanged(request.current_workspace_revision, true)
                    {
                        IsolationCommitOutcome::Committed => {
                            result.published_content = Some(execute.text);
                            result.review_cycles = cycle;
                            result.usage = usage.snapshot();
                            return result;
                        }
                        IsolationCommitOutcome::Conflict => {
                            return AutoWorkResult {
                                status: RunStatus::Conflict,
                                review_cycles: cycle,
                                usage: usage.snapshot(),
                                warning: Some("workspace changed during isolated execution".into()),
                                ..result
                            }
                        }
                        IsolationCommitOutcome::Discarded => {
                            unreachable!("review pass commits prepared transaction")
                        }
                    },
                    ReviewVerdict::Fail { findings } => {
                        transaction.discard();
                        result.review_cycles = cycle;
                        if cycle == 3 {
                            let mut failed = AutoWorkResult::failed(
                                "review failed after three cycles",
                                usage.snapshot(),
                                result.phase_log,
                            );
                            failed.work_path = result.work_path;
                            failed.review_depth = result.review_depth;
                            failed.decision_source = result.decision_source;
                            failed.review_cycles = cycle;
                            return failed;
                        }
                        feedback = findings;
                    }
                }
            }
        }
    }
    result.usage = usage.snapshot();
    result
}

fn validate_path(routes: &RoutePlan, path: WorkPath) -> Result<(), PipelineError> {
    for phase in required_phases(path) {
        let _ = routes.route_for(*phase)?;
        if !routes.phase_tools.contains_key(phase) {
            return Err(PipelineError::ToolPolicyInvalid { phase: *phase });
        }
        let policy = routes.policy_for(*phase);
        if *phase == Phase::Judge
            && (!policy.tools.is_empty() || !policy.execution_allowlist.is_empty())
        {
            return Err(PipelineError::ToolPolicyInvalid { phase: *phase });
        }
        if *phase != Phase::Execute
            && policy
                .tools
                .iter()
                .any(|tool| !phase_allows_tool(*phase, tool.safety))
        {
            return Err(PipelineError::ToolPolicyInvalid { phase: *phase });
        }
    }
    Ok(())
}

fn invoke_phase<R: PhaseRunner>(
    phase: Phase,
    path: WorkPath,
    depth: ReviewDepth,
    decision_source: Option<DecisionSource>,
    input: PhaseInput,
    routes: &RoutePlan,
    runner: &mut R,
    budget: &mut CallBudget,
    usage: &mut RunUsageAccumulator,
    log: &mut Vec<PhaseLogEntry>,
) -> Result<PhaseResult, PipelineError> {
    budget
        .try_acquire()
        .map_err(|_| PipelineError::ProviderCallBudgetExhausted)?;
    let route = routes.route_for(phase)?;
    let policy = routes.policy_for(phase);
    let visibility = phase_output_visibility(path, phase);
    let spec = PhaseCallSpec {
        phase,
        route: route.clone(),
        tools: policy.tools,
        execution_allowlist: policy.execution_allowlist,
        visibility,
    };
    let result = runner.invoke(&spec, input);
    // A provider tool call is never executable merely because the provider
    // returned it.  Apply the complete code-owned gate before any executor
    // continuation: phase allowlist, frozen catalog, effective permission,
    // one-shot approval and backend enforcement.
    if let Some(tool_name) = result.tool_calls.iter().find(|tool_name| {
        let latest_permission = routes
            .latest_permissions
            .get(*tool_name)
            .copied()
            .or_else(|| {
                spec.tools
                    .iter()
                    .find(|tool| tool.definition.name == **tool_name)
                    .map(|tool| tool.permission)
            })
            .unwrap_or(ToolPermission::Unknown);
        authorize_tool_call(
            tool_name,
            phase,
            &spec.execution_allowlist,
            &spec.tools,
            latest_permission,
            routes.approved_tools.contains(*tool_name),
            routes.backend_enforced,
        )
        .is_err()
    }) {
        if let Some(frame) = result.usage {
            usage.record_frame(frame);
            usage.finish_call(0);
        }
        log.push(PhaseLogEntry {
            phase,
            model_id: route.model_id.clone(),
            route_source: match route.source {
                RouteSource::ExplicitRole => "explicit".into(),
                RouteSource::InheritedStart => "inherited".into(),
            },
            status: "tool-rejected".into(),
            visibility,
            usage: result.usage.map(UsageFrameDto::from),
            work_path: Some(path),
            review_depth: Some(depth),
            decision_source,
        });
        return Err(PipelineError::ToolCallRejected {
            phase,
            tool_name: tool_name.clone(),
        });
    }
    if let Some(frame) = result.usage {
        usage.record_frame(frame);
        usage.finish_call(0);
    }
    log.push(PhaseLogEntry {
        phase,
        model_id: route.model_id,
        route_source: match route.source {
            RouteSource::ExplicitRole => "explicit".into(),
            RouteSource::InheritedStart => "inherited".into(),
        },
        status: phase_status(result.terminal).into(),
        visibility,
        usage: result.usage.map(UsageFrameDto::from),
        work_path: Some(path),
        review_depth: Some(depth),
        decision_source,
    });
    Ok(result)
}

fn valid_text_terminal(result: &PhaseResult) -> bool {
    result.terminal == PhaseTerminal::Completed
        && result.tool_calls.is_empty()
        && !result.text.trim().is_empty()
}

fn phase_status(terminal: PhaseTerminal) -> &'static str {
    match terminal {
        PhaseTerminal::Completed => "completed",
        PhaseTerminal::Truncated => "truncated",
        PhaseTerminal::Cancelled => "cancelled",
        PhaseTerminal::ProviderError => "provider-error",
    }
}

fn terminal_to_judge(terminal: PhaseTerminal) -> JudgeTerminal {
    match terminal {
        PhaseTerminal::Completed => JudgeTerminal::Completed,
        PhaseTerminal::Truncated => JudgeTerminal::Truncated,
        PhaseTerminal::Cancelled => JudgeTerminal::Cancelled,
        PhaseTerminal::ProviderError => JudgeTerminal::ProviderError,
    }
}

fn terminal_to_review(terminal: PhaseTerminal) -> ReviewTerminal {
    match terminal {
        PhaseTerminal::Completed => ReviewTerminal::Completed,
        PhaseTerminal::Truncated => ReviewTerminal::Truncated,
        PhaseTerminal::Cancelled => ReviewTerminal::Cancelled,
        PhaseTerminal::ProviderError => ReviewTerminal::ProviderError,
    }
}

fn error_message(error: &PipelineError) -> String {
    match error {
        PipelineError::RouteUnavailable { phase } => format!("route unavailable for {phase:?}"),
        PipelineError::ToolPolicyInvalid { phase } => format!("tool policy invalid for {phase:?}"),
        PipelineError::InvalidPhaseResult { phase } => {
            format!("invalid phase result for {phase:?}")
        }
        PipelineError::WriteAuthorizationRequired => "write authorization required".into(),
        PipelineError::ProviderCallBudgetExhausted => "provider call budget exhausted".into(),
        PipelineError::ToolCallRejected { phase, tool_name } => {
            format!("tool call rejected in {phase:?}: {tool_name}")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::auto_work_contract::{
        MutationKind, MutationLedgerEntry, RequestedAction, ToolPermission, ToolSafety,
    };

    #[derive(Default)]
    struct ScriptedRunner {
        outputs: Vec<PhaseResult>,
        seen: Vec<(Phase, OutputVisibility, PhaseInput, String)>,
    }

    impl ScriptedRunner {
        fn new(outputs: Vec<PhaseResult>) -> Self {
            Self {
                outputs,
                seen: Vec::new(),
            }
        }
    }

    impl PhaseRunner for ScriptedRunner {
        fn invoke(&mut self, spec: &PhaseCallSpec, input: PhaseInput) -> PhaseResult {
            self.seen.push((
                spec.phase,
                spec.visibility,
                input,
                spec.route.model_id.clone(),
            ));
            self.outputs.remove(0)
        }
    }

    fn mutation() -> MutationLedgerEntry {
        MutationLedgerEntry {
            id: "m1".into(),
            phase: Phase::Execute,
            tool_name: "filesystem.write".into(),
            relative_path: "src/lib.rs".into(),
            kind: MutationKind::Modify,
            before_digest: Some("a".into()),
            after_digest: Some("b".into()),
            timestamp: "now".into(),
        }
    }

    fn judge(route: &str) -> PhaseResult {
        PhaseResult::text(route)
    }

    fn write_request(action: RequestedAction) -> AutoWorkRequest {
        AutoWorkRequest {
            constraint: TaskConstraint {
                requested_action: action,
                review_policy: ReviewPolicy::Auto,
            },
            write_authorization: WriteAuthorization::ExplicitCommand,
            baseline_revision: 7,
            current_workspace_revision: 7,
            write_gate_approved: true,
        }
    }

    #[test]
    fn direct_and_plan_only_publish_only_public_text() {
        let routes = RoutePlan::single_model("one");
        let mut direct = ScriptedRunner::new(vec![
            judge("ROUTE: direct; REVIEW: none"),
            PhaseResult::text("answer"),
        ]);
        let direct_result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut direct);
        assert_eq!(direct_result.status, RunStatus::Completed);
        assert_eq!(direct_result.published_content.as_deref(), Some("answer"));
        assert_eq!(direct.seen[1].1, OutputVisibility::Public);

        let mut plan = ScriptedRunner::new(vec![PhaseResult::text("plan")]);
        let mut request = AutoWorkRequest::auto();
        request.constraint.requested_action = RequestedAction::Plan;
        let result = run_auto_work(request, &routes, &mut plan);
        assert_eq!(result.published_content.as_deref(), Some("plan"));
        assert_eq!(plan.seen[0].1, OutputVisibility::Public);
    }

    #[test]
    fn execute_direct_requires_review_before_single_publish() {
        let routes = RoutePlan::single_model("one");
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: standard"),
            PhaseResult {
                text: "candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(write_request(RequestedAction::Auto), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Completed);
        assert_eq!(result.published_content.as_deref(), Some("candidate"));
        assert_eq!(result.review_cycles, 1);
        assert_eq!(
            runner
                .seen
                .iter()
                .filter(|(phase, _, _, _)| *phase == Phase::Review)
                .count(),
            1
        );
    }

    #[test]
    fn plan_execute_keeps_plan_internal_and_repairs_after_fail() {
        let routes = RoutePlan::single_model("one").with_override(Phase::Review, "reviewer");
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: plan_execute; REVIEW: standard"),
            PhaseResult::text("internal plan"),
            PhaseResult {
                text: "bad candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- fix bug"),
            PhaseResult {
                text: "fixed candidate".into(),
                mutations: vec![mutation()],
                result_revision: 9,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(write_request(RequestedAction::Auto), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Completed);
        assert_eq!(result.published_content.as_deref(), Some("fixed candidate"));
        assert_eq!(result.review_cycles, 2);
        assert_eq!(runner.seen[1].1, OutputVisibility::Internal);
        assert_eq!(runner.seen[3].3, "reviewer");
    }

    #[test]
    fn denied_write_gate_stops_without_execute_or_mutation() {
        let routes = RoutePlan::single_model("one");
        let mut runner =
            ScriptedRunner::new(vec![judge("ROUTE: execute_direct; REVIEW: standard")]);
        let mut request = AutoWorkRequest::auto();
        request.write_gate_approved = false;
        let result = run_auto_work(request, &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Stopped);
        assert_eq!(runner.seen.len(), 1);
    }

    #[test]
    fn review_third_failure_discards_candidate() {
        let routes = RoutePlan::single_model("one");
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: standard"),
            PhaseResult {
                text: "candidate 1".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- one"),
            PhaseResult {
                text: "candidate 2".into(),
                mutations: vec![mutation()],
                result_revision: 9,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- two"),
            PhaseResult {
                text: "candidate 3".into(),
                mutations: vec![mutation()],
                result_revision: 10,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- three"),
        ]);
        let result = run_auto_work(write_request(RequestedAction::Auto), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
        assert!(result.published_content.is_none());
        assert_eq!(result.review_cycles, 3);
    }

    #[test]
    fn workspace_drift_conflicts_after_review_pass() {
        let routes = RoutePlan::single_model("one");
        let mut request = write_request(RequestedAction::Auto);
        request.current_workspace_revision = 8;
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: standard"),
            PhaseResult {
                text: "candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(request, &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Conflict);
        assert!(result.published_content.is_none());
    }

    #[test]
    fn malformed_auto_judge_falls_back_to_public_plan() {
        let routes = RoutePlan::single_model("one");
        let mut runner =
            ScriptedRunner::new(vec![judge("not a route"), PhaseResult::text("safe plan")]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.work_path, Some(WorkPath::PlanOnly));
        assert_eq!(result.decision_source, Some(DecisionSource::Fallback));
        assert_eq!(result.published_content.as_deref(), Some("safe plan"));
    }

    #[test]
    fn read_phase_rejects_mutating_catalog_before_runner_call() {
        let policy = PhaseToolPolicy {
            tools: vec![CatalogTool::test(
                "filesystem.write",
                ToolSafety::Mutating,
                ToolPermission::AllowAlways,
            )],
            execution_allowlist: HashSet::from(["filesystem.write".into()]),
        };
        let routes = RoutePlan::single_model("one").with_tools(Phase::Direct, policy);
        let mut runner = ScriptedRunner::new(vec![judge("ROUTE: direct; REVIEW: none")]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
        assert_eq!(runner.seen.len(), 1);
    }

    #[test]
    fn strict_review_policy_upgrades_judge_depth() {
        let routes = RoutePlan::single_model("one");
        let mut request = write_request(RequestedAction::Auto);
        request.constraint.review_policy = ReviewPolicy::Strict;
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: light"),
            PhaseResult {
                text: "candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(request, &routes, &mut runner);
        assert_eq!(result.review_depth, ReviewDepth::Strict);
    }

    #[test]
    fn executor_gate_rejects_unknown_tool_before_execution() {
        let policy = PhaseToolPolicy {
            tools: vec![CatalogTool::test(
                "filesystem.read",
                ToolSafety::ReadOnly,
                ToolPermission::AllowAlways,
            )],
            execution_allowlist: HashSet::from(["filesystem.read".into()]),
        };
        let routes = RoutePlan::single_model("one").with_tools(Phase::Direct, policy);
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: direct; REVIEW: none"),
            PhaseResult {
                tool_calls: vec!["terminal.exec".into()],
                ..PhaseResult::text("ignored")
            },
        ]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
        assert!(result
            .warning
            .as_deref()
            .unwrap_or_default()
            .contains("tool call rejected"));
        assert_eq!(
            result.phase_log.last().map(|entry| entry.status.as_str()),
            Some("tool-rejected")
        );
    }

    #[test]
    fn executor_gate_rejects_ask_without_approval() {
        let policy = PhaseToolPolicy {
            tools: vec![CatalogTool::test(
                "workspace.inspect",
                ToolSafety::ReadOnly,
                ToolPermission::Ask,
            )],
            execution_allowlist: HashSet::from(["workspace.inspect".into()]),
        };
        let routes = RoutePlan::single_model("one").with_tools(Phase::Direct, policy);
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: direct; REVIEW: none"),
            PhaseResult {
                tool_calls: vec!["workspace.inspect".into()],
                ..PhaseResult::text("ignored")
            },
        ]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
    }
}
