//! One integration-test binary for the sync types (fewer link steps; CI-SPEED-SYNC).
//! Module names avoid `data_safety_`: the G3 filter selects by test function name.

mod codec_fuzz;
mod heavy;
mod schema_snapshot;
