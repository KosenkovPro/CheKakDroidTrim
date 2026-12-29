use crate::{R, Scan, firmware};
use serde::Deserialize;
use std::collections::BTreeMap;

// Captured before preview, never reconstructed from the post-confirmation scan.
#[derive(Deserialize)]
pub struct PlanContext {
    pub serial: String,
    pub current: u32,
    pub sdk: u32,
    pub fingerprint: String,
    #[serde(deserialize_with = "profile_map")]
    pub generations: BTreeMap<u32, u32>,
}

// Internally tagged jobs buffer JSON keys as strings before decoding the payload.
fn profile_map<'de, D: serde::Deserializer<'de>>(input: D) -> Result<BTreeMap<u32, u32>, D::Error> {
    use serde::de::Error;
    struct Profiles;
    impl<'de> serde::de::Visitor<'de> for Profiles {
        type Value = BTreeMap<u32, u32>;

        fn expecting(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            out.write_str("distinct Android profile IDs and serial numbers")
        }

        fn visit_map<A: serde::de::MapAccess<'de>>(
            self,
            mut map: A,
        ) -> Result<Self::Value, A::Error> {
            let mut result = BTreeMap::new();
            let mut serials = std::collections::BTreeSet::new();
            while let Some((key, serial)) = map.next_entry::<String, u32>()? {
                let id = key.parse::<u32>().map_err(A::Error::custom)?;
                if id.to_string() != key
                    || id > i32::MAX as u32
                    || serial > i32::MAX as u32
                    || !serials.insert(serial)
                    || result.insert(id, serial).is_some()
                {
                    return Err(A::Error::custom("Ambiguous Android profile identity"));
                }
            }
            Ok(result)
        }
    }
    input.deserialize_map(Profiles)
}

impl PlanContext {
    pub fn generation(&self, user: u32) -> R<u32> {
        self.generations
            .get(&user)
            .copied()
            .ok_or_else(|| "Missing profile identity".into())
    }

    pub fn check_profiles(&self, live: &BTreeMap<u32, u32>) -> R<()> {
        if !self.generations.contains_key(&self.current) {
            return Err("Missing profile identity".into());
        }
        if self
            .generations
            .iter()
            .any(|(id, generation)| live.get(id) != Some(generation))
        {
            return Err("Android profile was replaced".into());
        }
        Ok(())
    }

    pub fn check_scan(&self, d: &Scan) -> R<()> {
        if self.serial != d.serial {
            return Err("Device mismatch".into());
        }
        if d.current != Some(self.current) {
            return Err("Active user changed or unavailable".into());
        }
        if d.sdk != Some(self.sdk)
            || d.props
                .get("ro.build.fingerprint")
                .and_then(|v| firmware::readable(v))
                != Some(self.fingerprint.as_str())
        {
            return Err("Firmware changed".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_profile_aliases_before_plan_execution() {
        let decode = |rows: &str| {
            let prefix =
                r#"{"serial":"test","current":0,"sdk":36,"fingerprint":"f","generations":"#;
            serde_json::from_str::<PlanContext>(&[prefix, rows, "}"].concat())
        };
        for rows in [
            r#"{"0":1,"0":2}"#,
            r#"{"0":1,"00":2}"#,
            r#"{"0":1,"10":1}"#,
            r#"{"0":2147483648}"#,
        ] {
            assert!(decode(rows).is_err());
        }
        let plan = decode(r#"{"0":0,"10":42}"#).unwrap();
        assert!(plan.check_profiles(&[(0, 0), (10, 43)].into()).is_err());
        assert!(plan.check_profiles(&[(0, 0), (10, 42)].into()).is_ok());
    }
}
