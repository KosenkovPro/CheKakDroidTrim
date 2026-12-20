//! Bounded Android binary XML reader for installed APK manifests.
use crate::R;
use serde::Serialize;
use std::collections::BTreeMap;

const BAD: &str = "Malformed Android binary XML";
const NONE: u32 = u32::MAX;
const ANDROID: &str = "http://schemas.android.com/apk/res/android";
fn word(b: &[u8], i: usize) -> R<u16> {
    Ok(u16::from_le_bytes(
        b.get(i..i + 2).ok_or(BAD)?.try_into().unwrap(),
    ))
}
fn int(b: &[u8], i: usize) -> R<u32> {
    Ok(u32::from_le_bytes(
        b.get(i..i + 4).ok_or(BAD)?.try_into().unwrap(),
    ))
}
fn length(b: &[u8], wide: bool) -> R<(usize, &[u8])> {
    let (n, mask, width) = if wide {
        (word(b, 0)? as usize, 0x8000, 2)
    } else {
        (*b.first().ok_or(BAD)? as usize, 0x80, 1)
    };
    if n & mask == 0 {
        return Ok((n, &b[width..]));
    }
    let low = if wide {
        word(b, 2)? as usize
    } else {
        *b.get(1).ok_or(BAD)? as usize
    };
    Ok((((n ^ mask) << (8 * width)) | low, &b[2 * width..]))
}

struct Pool<'a> {
    offsets: &'a [u8],
    data: &'a [u8],
    wide: bool,
    remaining: usize,
}
impl<'a> Pool<'a> {
    fn new(b: &'a [u8], h: usize) -> R<Self> {
        let count = int(b, 8)? as usize;
        let start = int(b, 20)? as usize;
        if h < 28 || count > 250_000 || start < h + 4 * count {
            return Err(BAD.into());
        }
        Ok(Self {
            offsets: b.get(h..h + 4 * count).ok_or(BAD)?,
            data: b.get(start..).ok_or(BAD)?,
            wide: int(b, 16)? & 256 == 0,
            remaining: 8 * 1024 * 1024,
        })
    }
    fn get(&mut self, i: u32) -> R<String> {
        if i as usize >= self.offsets.len() / 4 {
            return Err(BAD.into());
        }
        let b = self
            .data
            .get(int(self.offsets, i as usize * 4)? as usize..)
            .ok_or(BAD)?;
        let (units, b) = length(b, self.wide)?;
        if units > 131072 {
            return Err(BAD.into());
        }
        self.remaining = self
            .remaining
            .checked_sub(units * 3 + 1)
            .ok_or("Manifest string budget exceeded")?;
        if self.wide {
            if word(b, units * 2)? != 0 {
                return Err(BAD.into());
            }
            let chars: Vec<_> = b[..units * 2]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|p| u16::from_le_bytes([p[0], p[1]]))
                .collect();
            String::from_utf16(&chars).map_err(|_| BAD.into())
        } else {
            let (n, b) = length(b, false)?;
            if b.get(n) != Some(&0) {
                return Err(BAD.into());
            }
            let s = std::str::from_utf8(&b[..n]).map_err(|_| BAD)?;
            if s.encode_utf16().count() != units {
                return Err(BAD.into());
            }
            Ok(s.into())
        }
    }
    fn name(&mut self, b: &[u8]) -> R<String> {
        let name = self.get(int(b, 4)?)?;
        if name.is_empty() || name.contains([':', '{', '}']) {
            return Err(BAD.into());
        }
        let ns = int(b, 0)?;
        if ns == NONE {
            return Ok(name);
        }
        let uri = self.get(ns)?;
        Ok(if uri == ANDROID {
            format!("android:{name}")
        } else {
            format!("{{{uri}}}{name}")
        })
    }
    fn value(&mut self, a: &[u8]) -> R<String> {
        if word(a, 12)? != 8 {
            return Err(BAD.into());
        }
        let v = int(a, 16)?;
        Ok(match a[15] {
            3 => self.get(v)?,
            1 => format!("@0x{v:08x}"),
            2 => format!("?0x{v:08x}"),
            16 => v.to_string(),
            17 => format!("0x{v:x}"),
            18 => (v != 0).to_string(),
            kind => format!("type-{kind}:0x{v:08x}"),
        })
    }
}
#[derive(Debug, Serialize)]
pub struct Node {
    pub tag: String,
    pub attrs: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<Node>,
}

pub fn parse(b: &[u8]) -> R<Node> {
    if b.len() > 8 * 1024 * 1024
        || word(b, 0)? != 3
        || word(b, 2)? != 8
        || int(b, 4)? as usize != b.len()
    {
        return Err(BAD.into());
    }
    let mut rest = &b[8..];
    let mut pool = None;
    let mut stack: Vec<Node> = Vec::new();
    let mut root = None;
    let mut count = 0;
    while !rest.is_empty() {
        let kind = word(rest, 0)?;
        let h = word(rest, 2)? as usize;
        let size = int(rest, 4)? as usize;
        if h < 8 || h > size || size > rest.len() {
            return Err(BAD.into());
        }
        let (chunk, next) = rest.split_at(size);
        rest = next;
        let ext = &chunk[h..];
        match kind {
            1 if pool.is_none() => pool = Some(Pool::new(chunk, h)?),
            0x180 | 0x100 | 0x101 | 0x104 => (),
            0x102 if h >= 16 => {
                let p = pool.as_mut().ok_or(BAD)?;
                let tag = p.name(ext)?;
                let start = word(ext, 8)? as usize;
                let stride = word(ext, 10)? as usize;
                let n = word(ext, 12)? as usize;
                count += n + 1;
                if root.is_some()
                    || stack.len() >= 64
                    || count > 150_000
                    || start < 20
                    || stride < 20
                    || n > 1024
                    || start + n * stride > ext.len()
                {
                    return Err(BAD.into());
                }
                let mut attrs = BTreeMap::new();
                for a in ext[start..start + n * stride].chunks_exact(stride) {
                    if attrs.insert(p.name(a)?, p.value(a)?).is_some() {
                        return Err("Duplicate manifest attribute".into());
                    }
                }
                stack.push(Node {
                    tag,
                    attrs,
                    children: vec![],
                });
            }
            0x103 if h >= 16 => {
                let node = stack.pop().ok_or(BAD)?;
                if node.tag != pool.as_mut().ok_or(BAD)?.name(ext)? {
                    return Err(BAD.into());
                }
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node)
                } else {
                    root = Some(node)
                }
            }
            _ => return Err(BAD.into()),
        }
    }
    root.filter(|x| x.tag == "manifest").ok_or(BAD.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn words(v: &[u32]) -> Vec<u8> {
        v.iter().flat_map(|x| x.to_le_bytes()).collect()
    }
    fn fixture(wide: bool) -> Vec<u8> {
        let mut strings = if wide { vec![8, 0] } else { vec![8, 8] };
        for c in b"manifest" {
            strings.push(*c);
            if wide {
                strings.push(0)
            }
        }
        strings.extend([0, 0]);
        let pool = 32 + strings.len() as u32;
        let mut xml = words(&[
            0x80003,
            8 + pool + 36 + 24,
            0x1c0001,
            pool,
            1,
            0,
            if wide { 0 } else { 256 },
            32,
            0,
            0,
        ]);
        xml.extend(strings);
        xml.extend(words(&[0x100102, 36, 1, NONE, NONE, 0, 0x140014, 0, 0]));
        xml.extend(words(&[0x100103, 24, 1, NONE, NONE, 0]));
        xml
    }
    #[test]
    fn both_string_encodings_and_truncations() {
        for wide in [false, true] {
            let mut xml = fixture(wide);
            assert_eq!(parse(&xml).unwrap().tag, "manifest");
            for n in 8..xml.len() {
                xml[4..8].copy_from_slice(&(n as u32).to_le_bytes());
                assert!(parse(&xml[..n]).is_err());
            }
        }
    }
    #[test]
    fn invalid_string_offsets_lengths_and_chunks() {
        for (i, v) in [
            (12, 0),
            (16, u32::MAX),
            (36, u32::MAX),
            (40, u32::MAX),
            (56, 1),
            (72, NONE),
            (76, 1),
            (80, 1),
            (108, NONE),
        ] {
            let mut xml = fixture(false);
            xml[i..i + 4].copy_from_slice(&v.to_le_bytes());
            assert!(parse(&xml).is_err(), "offset {i}");
        }
    }
    #[test]
    fn long_lengths_and_bad_continuations() {
        assert_eq!(length(&[0x81, 1, 42], false).unwrap(), (257, &[42u8][..]));
        assert_eq!(
            length(&[1, 128, 1, 0, 42], true).unwrap(),
            (65537, &[42u8][..])
        );
        assert!(length(&[0x80], false).is_err());
        assert!(length(&[0, 128, 1], true).is_err());
    }
}
