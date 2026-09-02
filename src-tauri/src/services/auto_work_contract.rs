//! Dormant Auto Work request/audit contracts introduced in Stage A.
//!
//! These types are additive only: the production dispatcher continues to use
//! the legacy composer `modeId` until the activation gate is implemented.

use serde::{Deserialize, Serialize};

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
