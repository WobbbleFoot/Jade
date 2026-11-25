//! The combined JSON Schema of the protocol, compared against `schema/sync-v1.schema.json` by
//! `tests/schema_snapshot.rs` so client and server can't drift.
//!
//! The document has three parts:
//! - `protocol_version`: [`crate::PROTOCOL_VERSION`].
//! - `endpoints`: every endpoint with its method, path, auth and body (`$ref`s into `$defs`).
//! - `$defs`: JSON Schema (draft 2020-12) of every wire type, including `ErrorResponse`.

use schemars::SchemaGenerator;
use schemars::generate::SchemaSettings;
use serde_json::{Map, Value, json};

use crate::endpoints::{Body, endpoints};
use crate::{ErrorResponse, PROTOCOL_VERSION};

/// Path of the committed snapshot, relative to this crate's root.
pub const SNAPSHOT_PATH: &str = "schema/sync-v1.schema.json";

/// Builds the protocol schema document.
pub fn protocol_schema() -> Value {
    let mut generator: SchemaGenerator = SchemaSettings::draft2020_12().into_generator();
    let error = generator.subschema_for::<ErrorResponse>();
    let endpoint_list: Vec<Value> = endpoints()
        .into_iter()
        .map(|endpoint| {
            json!({
                "method": endpoint.method.as_str(),
                "path": endpoint.path,
                "auth": endpoint.auth,
                "request": body_schema(&mut generator, endpoint.request),
                "response": body_schema(&mut generator, endpoint.response),
            })
        })
        .collect();
    let definitions: Map<String, Value> = generator.take_definitions(true);
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "Athena Sync protocol",
        "protocol_version": PROTOCOL_VERSION,
        "error": error.to_value(),
        "endpoints": endpoint_list,
        "$defs": definitions,
    })
}

fn body_schema(generator: &mut SchemaGenerator, body: Body) -> Value {
    match body {
        Body::None => json!({ "kind": "none" }),
        Body::Json(schema) => json!({ "kind": "json", "schema": schema(generator).to_value() }),
        Body::Query(schema) => json!({ "kind": "query", "schema": schema(generator).to_value() }),
        Body::Binary(content_type) => json!({ "kind": "binary", "content_type": content_type }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refs(value: &Value, out: &mut Vec<String>) {
        match value {
            Value::Object(map) => {
                if let Some(Value::String(target)) = map.get("$ref") {
                    out.push(target.clone());
                }
                map.values().for_each(|v| refs(v, out));
            }
            Value::Array(items) => items.iter().for_each(|v| refs(v, out)),
            _ => {}
        }
    }

    #[test]
    fn every_ref_resolves() {
        let schema = protocol_schema();
        let defs = schema["$defs"].as_object().unwrap();
        let mut targets = Vec::new();
        refs(&schema, &mut targets);
        assert!(!targets.is_empty());
        for target in targets {
            let name = target
                .strip_prefix("#/$defs/")
                .unwrap_or_else(|| panic!("{target}"));
            assert!(defs.contains_key(name), "dangling $ref {target}");
        }
    }

    #[test]
    fn json_bodies_are_named_types() {
        // Named $refs keep the snapshot readable and make renames visible.
        for endpoint in protocol_schema()["endpoints"].as_array().unwrap() {
            for side in ["request", "response"] {
                let body = &endpoint[side];
                if body["kind"] == "json" || body["kind"] == "query" {
                    assert!(body["schema"]["$ref"].is_string(), "{endpoint}");
                }
            }
        }
    }

    #[test]
    fn deterministic() {
        assert_eq!(protocol_schema(), protocol_schema());
    }
}
