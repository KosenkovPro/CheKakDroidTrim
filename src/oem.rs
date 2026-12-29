use super::*;
pub use trim_core::oem_catalog::{component, detect, offline};
#[cfg(test)]
pub use trim_core::oem_catalog::{IDENTITY, catalog};

pub fn audit(t: &mut impl Transport, d: &Scan) -> Value {
    let detected = detect(t, d);
    let mut profiles = vec![];
    for u in &d.users {
        let complete = u.issues.is_empty() && u.id.is_some();
        let (roles, unavailable) = if let Some(id) = u.id.filter(|_| complete) {
            guard::role_report(t, &d.serial, id)
        } else {
            Default::default()
        };
        let mut protected = vec![];
        for (pkg, state) in &u.rows {
            let role = roles.get(pkg);
            if role.is_some() || guard::critical(pkg) {
                let divergent = d
                    .users
                    .iter()
                    .filter(|v| v.id != u.id && v.issues.is_empty())
                    .any(|v| v.rows.get(pkg).is_some_and(|s| s != state));
                protected.push(json!({"package":pkg,"state":state,"reason":role.map(String::as_str).or_else(||component(pkg)).unwrap_or("system"),"differentState":divergent}));
            }
        }
        profiles.push(json!({"user":u.id,"complete":complete,"work":u.work,"issues":u.issues,"protected":protected,"roles":roles,"unavailableRoles":unavailable,"roleProbeSkipped":!complete}));
    }
    json!({"firmware":firmware::read(t,d),"family":detected["family"],"firmwareFamilies":detected["firmwareFamilies"],"firmwareMismatch":detected["firmwareMismatch"],"firmwareUnreadable":detected["firmwareUnreadable"],"evidence":detected["evidence"],"signals":detected["signals"],"missing":detected["missing"],"unreadable":detected["unreadable"],"families":detected["families"],"conflict":detected["conflict"],"basis":detected["basis"],"profiles":profiles,"sdk":d.sdk,"scope":"OEM audit"})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audit_handles_missing_roles_and_denied_profiles() {
        struct Denied;
        impl Transport for Denied {
            fn run(&mut self, a: &[&str]) -> R<String> {
                assert!(!a.contains(&"999"));
                Err("denied".into())
            }
        }
        let mut d = Scan::default();
        d.props
            .insert("ro.product.vendor.brand".into(), "POCO".into());
        d.users.push(Profile {
            id: Some(999),
            issues: vec!["denied".into()],
            ..Default::default()
        });
        let v = audit(&mut Denied, &d);
        assert_eq!(v["family"], "Xiaomi");
        assert_eq!(v["profiles"][0]["complete"], false);
        assert_eq!(v["missing"].as_array().unwrap().len(), 7);
    }
    #[test]
    fn fallback_reads_uncached_markers_and_reports_failures() {
        struct Skin;
        impl Transport for Skin {
            fn run(&mut self, a: &[&str]) -> R<String> {
                match a[4] {
                    "ro.oxygen.version" => Ok("15".into()),
                    "ro.mi.os.version.name" => Err("denied".into()),
                    _ => Ok(String::new()),
                }
            }
        }
        let v = audit(&mut Skin, &Scan::default());
        assert_eq!(v["basis"], "firmwareProperty");
        assert_eq!(v["family"], "OnePlus");
        assert_eq!(v["firmwareUnreadable"], json!(["ro.mi.os.version.name"]));
    }
    #[test]
    fn protect_exact_ids_only() {
        for id in [
            "com.miui.packageinstaller",
            "com.oplus.launcher",
            "com.vivo.permissionmanager",
            "com.samsung.knox.securefolder",
            "com.hihonor.systemmanager",
        ] {
            assert!(guard::critical(id));
            assert!(!guard::critical(&format!("{id}.other")))
        }
    }
}
