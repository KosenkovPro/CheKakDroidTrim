"use strict";
function renderVector(layers) {
  if (!layers?.length) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 120;
  const ctx = canvas.getContext("2d");
  ctx.beginPath();
  ctx.arc(60, 60, 60, 0, Math.PI * 2);
  ctx.clip();
  const num = (v) => new Float32Array(new Uint32Array([Number(v)]).buffer)[0];
  const color = (x) => {
    let m = x?.match(/0x([a-f0-9]{8})$/i);
    return m ? "#" + m[1].slice(2) + m[1].slice(0, 2) : null;
  };
  let rendered = 0;
  for (const layer of layers) {
    const field = (s, k) =>
      s.match(new RegExp("android:" + k + "\\([^)]*\\)=(.*)"))?.[1]?.trim();
    const size = (k) => num(field(layer, k)?.split(")").pop());
    const w = size("viewportWidth"),
      h = size("viewportHeight");
    if (!w || !h) continue;
    ctx.save();
    ctx.translate(-30, -30);
    ctx.scale(180 / w, 180 / h);
    for (let chunk of layer.split("E: path ").slice(1)) {
      let data = field(chunk, "pathData")?.split('"')[1],
        fill = color(field(chunk, "fillColor")),
        stroke = color(field(chunk, "strokeColor"));
      if (!data || (!fill && !stroke)) continue;
      try {
        const path = new Path2D(data);
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill(
            path,
            field(chunk, "fillType")?.endsWith("0x1") ? "evenodd" : "nonzero",
          );
        }
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth =
            num(field(chunk, "strokeWidth")?.split(")").pop()) || 1;
          ctx.stroke(path);
        }
        rendered++;
      } catch {}
    }
    ctx.restore();
  }
  return rendered ? canvas.toDataURL() : null;
}
function cachedMedia(p) {
  const key = mediaKey(p);
  if (!media.has(key)) {
    try {
      const data = JSON.parse(localStorage.getItem("media:" + key));
      media.set(key, data);
    } catch {}
  }
  return media.get(key);
}
function cacheMedia(p, v) {
  v.icon ??= renderVector(v.layers);
  delete v.layers;
  if (v.error) return;
  const key = mediaKey(p);
  media.set(key, v);
  try {
    const keys = Object.keys(localStorage).filter((k) =>
      k.startsWith("media:"),
    );
    if (keys.length >= 80) localStorage.removeItem(keys[0]);
    localStorage.setItem("media:" + key, JSON.stringify(v));
  } catch {}
}
function graph(p) {
  const edges = new Map(),
    adj = new Map();
  function add(from, to, source) {
    if (typeof from !== "string" || typeof to !== "string") return;
    let key = JSON.stringify([from, to]);
    if (!edges.has(key)) edges.set(key, { from, to, sources: [] });
    edges.get(key).sources.push(source);
    for (let [a, b] of [
      [from, to],
      [to, from],
    ]) {
      if (!adj.has(a)) adj.set(a, new Set());
      adj.get(a).add(b);
    }
  }
  for (const c of cats)
    for (const [id, x] of Object.entries(c.data)) {
      for (let v of x.dependencies || []) add(id, v, c.format);
      for (let v of x.neededBy || []) add(v, id, c.format);
    }
  let seen = new Set(p ? [p] : Object.keys(user.rows));
  for (let id of seen) for (let v of adj.get(id) || []) seen.add(v);
  return {
    nodes: [...seen].map((id) => ({ id, state: user.rows[id] ?? null })),
    edges: [...edges.values()].filter((x) => seen.has(x.from)),
    scope: "catalog",
  };
}
function firmwareReports() {
  return community.filter(
    (x) =>
      x.build === d.props["ro.build.fingerprint"] &&
      (!x.locale || x.locale === d.props["ro.product.locale"]),
  );
}
function scenario() {
  const reports = firmwareReports().filter((x) => x.outcome === "restored");
  return reports
    .filter(
      (x) =>
        user.rows[x.package] === "Enabled" &&
        !assess(row([x.package, "Enabled"])).role,
    )
    .map((x) => x.package);
}
