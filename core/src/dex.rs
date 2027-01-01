//! Static DEX table inspection. No bytecode is loaded or executed.
use crate::R;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

fn u32_at(buf: &[u8], i: usize) -> R<usize> {
    let raw = buf.get(i..i + 4).ok_or("DEX offset")?;
    Ok(u32::from_le_bytes(raw.try_into().unwrap()) as usize)
}
fn short(buf: &[u8], i: usize) -> R<usize> {
    let raw = buf.get(i..i + 2).ok_or("DEX short")?;
    Ok(u16::from_le_bytes(raw.try_into().unwrap()) as usize)
}
fn table(buf: &[u8], header: usize, width: usize) -> R<(usize, usize)> {
    let n = u32_at(buf, header)?;
    let pos = u32_at(buf, header + 4)?;
    if n > 4_000_000 || pos + n * width > buf.len() || (n > 0 && pos < 112) {
        return Err("DEX table bounds".into());
    }
    Ok((n, pos))
}
fn string(buf: &[u8], strings: (usize, usize), id: usize) -> R<String> {
    if id >= strings.0 {
        return Err("DEX string id".into());
    }
    let mut pos = u32_at(buf, strings.1 + 4 * id)?;
    for _ in 0..5 {
        let b = *buf.get(pos).ok_or("DEX string offset")?;
        pos += 1;
        if b < 128 {
            let slice = &buf[pos..buf.len().min(pos + 4097)];
            let end = slice
                .iter()
                .position(|v| *v == 0)
                .ok_or("DEX descriptor length")?;
            return Ok(String::from_utf8_lossy(&slice[..end]).into_owned());
        }
    }
    Err("DEX string prefix".into())
}
/// Visit bounded constants without retaining the string pool or desktop state.
/// Returns the number of constants omitted because they exceeded the limit.
pub fn visit_strings(
    buf: &[u8],
    stopped: impl Fn() -> bool,
    mut visit: impl FnMut(&str),
) -> R<usize> {
    let mut skipped = 0;
    let strings = table(buf, 56, 4)?;
    for i in 0..strings.0 {
        if i % 1024 == 0 && stopped() {
            return Err("cancelled".into());
        }
        // Ignore long constants rather than returning private URL paths or payloads.
        match string(buf, strings, i) {
            Ok(value) => visit(&value),
            Err(e) if e == "DEX descriptor length" => skipped += 1,
            Err(e) => return Err(e),
        }
    }
    Ok(skipped)
}
fn namespace(ty: &str) -> Option<&str> {
    ty.trim_start_matches('[')
        .strip_prefix('L')?
        .rsplit_once('/')
        .map(|x| x.0)
}
fn rank(map: BTreeMap<String, usize>) -> Vec<(String, usize)> {
    let mut v = map.into_iter().collect::<Vec<_>>();
    v.sort_by_key(|x| std::cmp::Reverse(x.1));
    v.truncate(100);
    v
}
struct Tables {
    strings: (usize, usize),
    types: Vec<String>,
    np: usize,
    fields: (usize, usize),
    methods: (usize, usize),
    classes: (usize, usize),
}
fn tables(buf: &[u8]) -> R<Tables> {
    if !buf.starts_with(b"dex\n")
        || buf.get(7) != Some(&0)
        || u32_at(buf, 32)? != buf.len()
        || u32_at(buf, 40)? != 0x12345678
    {
        return Err("Unsupported DEX header".into());
    }
    let strings = table(buf, 56, 4)?;
    let (nt, types) = table(buf, 64, 4)?;
    let (np, _) = table(buf, 72, 12)?;
    let (nf, fields) = table(buf, 80, 8)?;
    let (nm, methods) = table(buf, 88, 8)?;
    let (nc, classes) = table(buf, 96, 32)?;
    if nt > 65536 || nc > nt || nf > 65536 || nm > 65536 {
        return Err("DEX index limit".into());
    }
    let mut descriptors = Vec::with_capacity(nt);
    for i in 0..nt {
        descriptors.push(string(buf, strings, u32_at(buf, types + 4 * i)?)?)
    }
    Ok(Tables {
        strings,
        types: descriptors,
        np,
        fields: (nf, fields),
        methods: (nm, methods),
        classes: (nc, classes),
    })
}

#[derive(Default)]
pub struct Symbols {
    pub definitions: BTreeSet<String>,
    pub references: BTreeSet<String>,
    pub dex_count: usize,
}
impl Symbols {
    pub fn add(&mut self, buf: &[u8]) -> R<()> {
        let Tables {
            types,
            classes: (nc, start),
            ..
        } = tables(buf)?;
        let mut local = BTreeSet::new();
        for i in 0..nc {
            let idx = u32_at(buf, start + i * 32)?;
            let ty = types.get(idx).ok_or("DEX class index")?;
            if !ty.starts_with('L') || !ty.ends_with(';') || !local.insert(idx) {
                return Err("Invalid DEX class".into());
            }
        }
        for (i, ty) in types.into_iter().enumerate() {
            if ty.contains(char::REPLACEMENT_CHARACTER) {
                continue;
            }
            if local.contains(&i) {
                self.definitions.insert(ty);
            } else {
                let ty = ty.trim_start_matches('[');
                if ty.starts_with('L') && ty.ends_with(';') {
                    self.references.insert(ty.into());
                }
            }
        }
        self.dex_count += 1;
        Ok(())
    }
}

/// Enumerate defined class descriptors and owner-qualified method IDs.
/// A method ID alone is not evidence that an instruction ran.
pub fn visit_members(
    buf: &[u8],
    stopped: impl Fn() -> bool,
    mut visit: impl FnMut(&str, Option<&str>),
) -> R<()> {
    let t = tables(buf)?;
    let owner = |id| t.types.get(id).map(String::as_str).ok_or("DEX type index");
    for i in 0..t.classes.0 {
        if i % 1024 == 0 && stopped() {
            return Err("cancelled".into());
        }
        visit(owner(u32_at(buf, t.classes.1 + 32 * i)?)?, None);
    }
    for i in 0..t.methods.0 {
        if i % 1024 == 0 && stopped() {
            return Err("cancelled".into());
        }
        let offset = t.methods.1 + i * 8;
        if short(buf, offset + 2)? >= t.np {
            return Err("DEX method prototype".into());
        }
        let name = string(buf, t.strings, u32_at(buf, offset + 4)?)?;
        visit(owner(short(buf, offset)?)?, Some(&name));
    }
    Ok(())
}

pub fn inspect(buf: &[u8], names: &mut BTreeSet<String>) -> R<Value> {
    let Tables {
        strings,
        types: descriptors,
        np,
        fields: (nf, fields),
        methods: (nm, methods),
        classes: (nc, classes),
    } = tables(buf)?;
    let nt = descriptors.len();
    let get = |idx: usize| {
        descriptors
            .get(idx)
            .map(String::as_str)
            .ok_or_else(|| String::from("DEX type index"))
    };
    let mut local = BTreeSet::new();
    let mut defined = BTreeMap::new();
    let mut links = BTreeMap::new();
    // Many class records may reuse a single interface list. Bound total work too.
    let mut interface_budget = 1_000_000usize;
    for i in 0..nc {
        let at = classes + 32 * i;
        let idx = u32_at(buf, at)?;
        let ty = get(idx)?;
        if !local.insert(idx) {
            return Err("Duplicate DEX class".into());
        }
        let parent = u32_at(buf, at + 8)?;
        let interfaces = u32_at(buf, at + 12)?;
        let mut parents = vec![];
        if parent != u32::MAX as usize {
            parents.push(get(parent)?)
        }
        if interfaces != 0 {
            let len = u32_at(buf, interfaces)?;
            interface_budget = interface_budget
                .checked_sub(len)
                .ok_or("DEX interface limit")?;
            if len > nt || interfaces + 4 + 2 * len > buf.len() {
                return Err("DEX interface table".into());
            }
            for j in 0..len {
                parents.push(get(short(buf, interfaces + 4 + 2 * j)?)?)
            }
        }
        if let Some(ns) = namespace(ty) {
            let ns = ns.replace('/', ".");
            names.insert(ns.clone());
            *defined.entry(ns.clone()).or_default() += 1;
            for target in parents.into_iter().filter_map(namespace) {
                let target = target.replace('/', ".");
                if target != ns {
                    *links.entry(format!("{ns} → {target}")).or_default() += 1
                }
            }
        }
    }
    let mut external = BTreeMap::new();
    for (i, t) in descriptors.iter().enumerate() {
        if !local.contains(&i)
            && let Some(ns) = namespace(t)
        {
            *external.entry(ns.replace('/', ".")).or_default() += 1
        }
    }
    let mut refs = BTreeMap::new();
    for (n, start) in [(nm, methods), (nf, fields)] {
        for i in 0..n {
            let at = start + i * 8;
            let owner = short(buf, at)?;
            if u32_at(buf, at + 4)? >= strings.0
                || short(buf, at + 2)? >= if start == methods { np } else { nt }
            {
                return Err("DEX member index".into());
            }
            if let Some(ns) = namespace(get(owner)?)
                && !local.contains(&owner)
            {
                *refs.entry(ns.replace('/', ".")).or_default() += 1
            }
        }
    }
    Ok(
        json!({"version":String::from_utf8_lossy(&buf[4..7]),"classes":nc,"typeIds":nt,"stringIds":strings.0,"methodIds":nm,"fieldIds":nf,"prototypes":np,"definedNamespaces":rank(defined),"externalTypeNamespaces":rank(external),"externalMemberOwners":rank(refs),"inheritanceAndInterfaces":rank(links)}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounds() {
        let mut buf = vec![0; 112];
        buf[..8].copy_from_slice(b"dex\n035\0");
        buf[32] = 112;
        buf[40..44].copy_from_slice(&0x12345678u32.to_le_bytes());
        assert_eq!(inspect(&buf, &mut BTreeSet::new()).unwrap()["classes"], 0);
        for offset in [56, 64, 72, 80, 88, 96] {
            buf[offset] = 1;
            assert!(inspect(&buf, &mut BTreeSet::new()).is_err());
            buf[offset] = 0
        }
        assert!(string(&[0x80; 10], (1, 0), 0).is_err());
    }
}

#[cfg(test)]
mod symbols_test {
    use super::*;
    fn write(buf: &mut [u8], at: usize, value: usize) {
        buf[at..at + 4].copy_from_slice(&(value as u32).to_le_bytes())
    }
    fn dex(names: &[&str]) -> Vec<u8> {
        let mut b = vec![0; 112 + names.len() * 8 + 32];
        b[..8].copy_from_slice(b"dex\n035\0");
        for (off, n) in [
            (40, 0x12345678),
            (56, names.len()),
            (60, 112),
            (64, names.len()),
            (68, 112 + names.len() * 4),
            (96, 1),
            (100, 112 + names.len() * 8),
        ] {
            write(&mut b, off, n)
        }
        for (i, name) in names.iter().enumerate() {
            let len = b.len();
            write(&mut b, 112 + i * 4, len);
            write(&mut b, 112 + (i + names.len()) * 4, i);
            b.push(name.len() as u8);
            b.extend_from_slice(name.as_bytes());
            b.push(0);
        }
        let len = b.len();
        write(&mut b, 32, len);
        b
    }
    #[test]
    fn member_evidence_uses_qualified_ids() {
        let mut b = dex(&[
            "Lapp/Main;",
            "Landroid/net/NetworkCapabilities;",
            "hasTransport",
        ]);
        let proto = b.len();
        let method = proto + 12;
        b.resize(method + 8, 0);
        for (off, value) in [
            (32, method + 8),
            (72, 1),
            (76, proto),
            (88, 1),
            (92, method),
            (method, 1),
            (method + 4, 2),
        ] {
            write(&mut b, off, value);
        }
        let mut found = vec![];
        visit_members(
            &b,
            || false,
            |ty, name| found.push(format!("{ty}{}", name.unwrap_or(""))),
        )
        .unwrap();
        assert_eq!(
            found,
            [
                "Lapp/Main;",
                "Landroid/net/NetworkCapabilities;hasTransport"
            ]
        );
        assert!(visit_members(&b, || true, |_, _| {}).is_err());
        b[method + 2] = 1;
        assert!(visit_members(&b, || false, |_, _| {}).is_err());
        b[method + 2] = 0;
        b[method] = 3;
        assert!(visit_members(&b, || false, |_, _| {}).is_err());
    }
    #[test]
    fn class_edges_member_owners_and_bad_indices() {
        let mut b = dex(&["Lapp/main/A;", "Lbase/B;", "Lapi/C;", "I"]);
        let class = 112 + 4 * 8;
        let interfaces = b.len();
        let proto = interfaces + 6;
        let field = proto + 12;
        let method = field + 8;
        b.resize(method + 8, 0);
        for (off, n) in [
            (32, method + 8),
            (class + 8, 1),
            (class + 12, interfaces),
            (interfaces, 1),
            (72, 1),
            (76, proto),
            (80, 1),
            (84, field),
            (88, 1),
            (92, method),
            (field, 1),
            (method, 1),
        ] {
            write(&mut b, off, n);
        }
        b[interfaces + 4] = 2;
        let mut names = BTreeSet::new();
        let v = inspect(&b, &mut names).unwrap();
        assert_eq!(names, BTreeSet::from(["app.main".to_owned()]));
        assert_eq!(v["externalMemberOwners"], json!([["base", 2]]));
        assert_eq!(
            v["inheritanceAndInterfaces"],
            json!([["app.main → api", 1], ["app.main → base", 1]])
        );
        for (offset, n, reason) in [
            (class, 4, "DEX type index"),
            (class + 8, 4, "DEX type index"),
            (interfaces, 5, "DEX interface table"),
            (interfaces, 1_000_001, "DEX interface limit"),
            (method + 4, 4, "DEX member index"),
            (method + 2, 1, "DEX member index"),
            (field + 2, 4, "DEX member index"),
            (128, 4, "DEX string id"),
        ] {
            let mut bad = b.clone();
            write(&mut bad, offset, n);
            assert_eq!(inspect(&bad, &mut BTreeSet::new()).unwrap_err(), reason);
        }
        let classes = b.len();
        b.extend_from_slice(&[0; 64]);
        write(&mut b, 32, classes + 64);
        write(&mut b, 96, 2);
        write(&mut b, 100, classes);
        assert_eq!(inspect(&b, &mut names).unwrap_err(), "Duplicate DEX class");
    }
    #[test]
    fn strings_are_bounded_and_cancellable() {
        let mut b = dex(&["first", "last"]);
        let mut strings = Vec::new();
        assert_eq!(
            visit_strings(&b, || false, |s| strings.push(s.to_owned())),
            Ok(0)
        );
        assert_eq!(strings, ["first", "last"]);
        assert_eq!(
            visit_strings(&b, || true, |_| panic!()).unwrap_err(),
            "cancelled"
        );
        let p = b.len();
        write(&mut b, 112, p);
        assert_eq!(
            visit_strings(&b, || false, |_| panic!()).unwrap_err(),
            "DEX string offset"
        );
        b.extend_from_slice(&[0x80; 5]);
        assert_eq!(
            visit_strings(&b, || false, |_| panic!()).unwrap_err(),
            "DEX string prefix"
        );
        b[p] = 1;
        b.extend_from_slice(&[65; 4100]);
        assert_eq!(
            visit_strings(&b, || false, |s| assert_eq!(s, "last")),
            Ok(1)
        );
    }
    #[test]
    fn multidex_type_tables_and_arrays() {
        let mut s = Symbols::default();
        s.add(&dex(&["La/First;", "[Lb/Provider;", "I", "Lc/Second;"]))
            .unwrap();
        s.add(&dex(&["Lc/Second;", "[[Lb/Provider;"])).unwrap();
        assert_eq!(s.dex_count, 2);
        assert_eq!(s.definitions.len(), 2);
        assert_eq!(
            s.references
                .difference(&s.definitions)
                .cloned()
                .collect::<Vec<_>>(),
            ["Lb/Provider;"]
        );
        assert!(s.add(&dex(&["I"])).is_err());
    }
}
