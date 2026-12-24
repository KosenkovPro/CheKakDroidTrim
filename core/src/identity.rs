//! Android user IDs can be reused. Pair them with the user manager's serial
//! number for the lifetime of a profile on a given Android installation.
use crate::{R, Transport, shell};
use std::collections::{BTreeMap, BTreeSet};

pub fn generations(t: &mut impl Transport, device: &str) -> R<BTreeMap<u32, u32>> {
    parse(&shell(
        t,
        device,
        "dumpsys user | grep 'UserInfo.*serialNo='",
    )?)
}

fn number(value: &str) -> R<u32> {
    value
        .parse::<u32>()
        .ok()
        .filter(|n| n.to_string() == value && *n <= i32::MAX as u32)
        .ok_or_else(|| "Invalid Android profile number".into())
}

fn parse(text: &str) -> R<BTreeMap<u32, u32>> {
    let mut ids = BTreeMap::new();
    let mut serials = BTreeSet::new();
    for line in text.lines().map(str::trim).filter(|v| !v.is_empty()) {
        let invalid = "Ambiguous Android profile identity";
        let (id, body) = line
            .strip_prefix("UserInfo{")
            .and_then(|v| v.split_once(':'))
            .ok_or(invalid)?;
        // Android names can contain colons, braces and the text "serialNo=".
        let (description, tail) = body.rsplit_once('}').ok_or(invalid)?;
        let (_, flags) = description.rsplit_once(':').ok_or(invalid)?;
        if flags.is_empty() || !flags.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(invalid.into());
        }
        let mut values = tail
            .split_whitespace()
            .filter_map(|x| x.strip_prefix("serialNo="));
        let serial = number(values.next().ok_or(invalid)?)?;
        if values.next().is_some()
            || !serials.insert(serial)
            || ids.insert(number(id)?, serial).is_some()
        {
            return Err(invalid.into());
        }
    }
    if ids.is_empty() {
        return Err("Missing profile serial numbers".into());
    }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identity_uses_only_the_metadata_after_the_name() {
        let result = parse("UserInfo{0:null:4c13} serialNo=0 isPrimary=true\r\n UserInfo{10:A:B} serialNo=10:400} serialNo=42 isPrimary=false").unwrap();
        assert_eq!(result, [(0, 0), (10, 42)].into());
    }
    #[test]
    fn incomplete_duplicate_and_untrusted_output_is_rejected() {
        for raw in [
            "",
            "Permission Denial",
            "UserInfo{0:a:13}",
            "UserInfo{0:a:13} serialNo=-1",
            "UserInfo{10:a:13} serialNo=2147483648",
            "UserInfo{0:a:13} serialNo=0 serialNo=1",
            "UserInfo{0:a:13} serialNo=1\nUserInfo{0:b:13} serialNo=2",
            "UserInfo{0:a:13} serialNo=1\nUserInfo{10:b:13} serialNo=1",
            "UserInfo{0:a:13} serialNo=0\nUserInfo{10:b:13}",
            "UserInfo{0:a:13} serialNo=0\nUserInfo{10:b:13} serialNo=+1",
        ] {
            assert!(parse(raw).is_err(), "{raw}");
        }
    }
}
