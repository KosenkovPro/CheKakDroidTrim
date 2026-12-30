use crate::R;
use serde_json::{Value, json};
#[derive(serde::Deserialize, serde::Serialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct MethodRequest {
    pub mode: String,
    pub query: String,
    pub owner: String,
    pub descriptor: String,
    pub engines: bool,
    pub variant: String,
    pub dex: u32,
    pub offset: u32,
    pub run: String,
}
pub fn method_request(request: &str, pin: &str, count: usize) -> R<MethodRequest> {
    let mut q: MethodRequest = serde_json::from_str(request).map_err(|e| e.to_string())?;
    if !matches!(
        q.mode.as_str(),
        "dex_classes" | "dex_methods" | "dex_compare" | "dex_references"
    ) || q.dex as usize >= count
        || q.offset > 100_000_000
        || q.query.len() > 4096
        || q.descriptor.len() > 65536
        || q.owner.len() > 65536
    {
        return Err("Invalid DEX selection".into());
    }
    if q.mode == "dex_compare" {
        if q.variant.is_empty() {
            q.variant = "auto".into();
        }
        if !matches!(
            q.variant.as_str(),
            "auto" | "simple" | "restructure" | "fallback"
        ) {
            return Err("Unknown JADX variant".into());
        }
    } else if !q.variant.is_empty() || q.engines {
        return Err("Unexpected variant".into());
    }
    let selected = matches!(q.mode.as_str(), "dex_compare" | "dex_references");
    if selected && q.descriptor.is_empty() {
        return Err("Missing method descriptor".into());
    }
    if (selected
        || !q.descriptor.is_empty()
        || !q.run.is_empty()
        || q.offset != 0
        || !q.owner.is_empty())
        && q.run != pin
    {
        return Err("Missing or stale APK fingerprint".into());
    }
    Ok(q)
}

pub fn markers(mut reader: impl std::io::BufRead) -> R<(usize, usize, Vec<Value>)> {
    let mut points = Vec::new();
    let mut line_number = 0;
    let mut offset = 0;
    let mut errors = 0;
    let mut stubs = 0;
    let mut buf = Vec::new();
    while reader
        .read_until(b'\n', &mut buf)
        .map_err(|e| e.to_string())?
        != 0
    {
        let line = String::from_utf8_lossy(&buf);
        line_number += 1;
        for (marker, count, kind) in [
            ("JADX ERROR:", &mut errors, "error"),
            ("Method not decompiled:", &mut stubs, "stub"),
        ] {
            for (at, _) in line.match_indices(marker) {
                *count += 1;
                if points.len() < 64 {
                    points.push(json!({"line":line_number,"offset":offset+at,"kind":kind,"message":line[at+marker.len()..].trim().chars().take(180).collect::<String>()}));
                }
            }
        }
        offset += buf.len();
        buf.clear();
    }
    Ok((errors, stubs, points))
}
#[test]
fn method_pin_and_bounds() {
    assert!(method_request(r#"{"mode":"dex_methods"}"#, "a", 1).is_ok());
    for r in [
        r#"{"mode":"dex_compare","descriptor":"x"}"#,
        r#"{"mode":"dex_classes","offset":1}"#,
        r#"{"mode":"dex_methods","run":"old"}"#,
        r#"{"mode":"dex_references","run":"a"}"#,
        r#"{"mode":"dex_methods","dex":1}"#,
        r#"{"mode":"dex_methods","engines":true}"#,
        r#"{"mode":"dex_compare","run":"a","descriptor":"t","variant":"invalid"}"#,
        r#"{"mode":"dex_methods","descriptor":"t"}"#,
        r#"{"mode":"dex_methods","offset":-1}"#,
        r#"{"mode":"dex_methods","path":".."}"#,
    ] {
        assert!(method_request(r, "a", 1).is_err());
    }
}

#[test]
fn streaming_markers_are_bounded() {
    let line = "x JADX ERROR: bad\nMethod not decompiled: y\n";
    let (a, b, rows) = markers(line.repeat(50).as_bytes()).unwrap();
    assert_eq!((a, b, rows.len()), (50, 50, 64));
    assert_eq!(rows[0]["offset"], 2);
    assert_eq!(rows[2]["offset"], line.len() + 2);
    assert_eq!(rows[1]["message"], "y");
    let q = method_request(
        r#"{"mode":"dex_compare","run":"a","descriptor":"m"}"#,
        "a",
        1,
    )
    .unwrap();
    assert_eq!(q.variant, "auto");
}
