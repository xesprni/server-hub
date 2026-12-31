use super::{
    Batch, FileRetention, InstanceLocks, Job, JobRetention, Part, Queue, Task, Transfer,
    TransferLifecycle, UpgradeProgress, WriteFence,
};
use crate::domain::*;
use crate::repository::*;
mod entity;
use entity::*;

mod batches;
mod fencing;
mod files;
mod jobs;
use crate::hosts::scope;
