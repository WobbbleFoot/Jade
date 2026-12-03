//! One integration-test binary for the sync server (fewer link steps; CI-SPEED-SYNC).
//! Module names avoid `data_safety_`: the G3 filter selects by test function name.

mod accounts;
mod client;
mod deploy_kit;
mod heavy;
mod logging;
mod media;
mod media_store;
mod reliability;
mod shutdown;
mod support;
mod sync;
