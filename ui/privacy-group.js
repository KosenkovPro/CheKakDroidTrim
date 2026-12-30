// One local approval pins all per-package plans. Each write still passes
// through the native identity, policy, cancellation and AppOp checks.
async function privacyGroup(a, io) {
  const {serial,user,preset,action,additionalPackages} = a;
  if (preset !== "background" || !Array.isArray(additionalPackages) ||
      !additionalPackages.length || additionalPackages.length > 9)
    throw Error("Expected 2–10 packages for background restrictions");
  const names = [a.package, ...additionalPackages];
  if (new Set(names).size !== names.length) throw Error("Duplicate privacy target");
  const rollback = ["preview_rollback","rollback"].includes(action);
  const writing = ["apply","rollback"].includes(action);
  if (!writing && !["preview","preview_rollback"].includes(action)) throw Error("Invalid action");
  const requests = names.map(p => ({package:io.resolve(p),user,preset,rollback}));
  const plans = [];
  for (const request of requests) {
    io.check();
    const p = await io.run(request);
    if (!p.digest || p.package !== request.package || p.profile !== user ||
        p.preset !== preset || p.rollback !== rollback || p.verified ||
        (plans.length && p.policy !== plans[0].policy)) throw Error("Privacy target changed");
    plans.push(p);
  }
  const digest = await io.hash(JSON.stringify(["privacy-group-v1",serial,user,preset,rollback,
    plans.map(p=>[p.package,p.digest])]));
  if ((writing || a.digest !== undefined) && a.digest !== digest)
    throw Error("Privacy group changed. Preview again");
  const plan = {mode:"privacy_group",profile:user,serial,preset,rollback,plans,digest,verified:false};
  if (!writing) return plan;
  if (!["advanced","expert"].includes(plans[0].policy)) throw Error("Requires advanced mode");
  io.check();
  if (!await io.confirm(plan)) throw "cancelled";
  const completed = [];
  for (const [i, request] of requests.entries()) {
    let attempted = false;
    try {
      io.check();
      attempted = true;
      const result = await io.run(request, plans[i].digest);
      if (!result.verified || result.digest !== plans[i].digest)
        throw Error("Unverified privacy write");
      completed.push(result);
    } catch (error) {
      // A missing reply does not authorize replay or a blind inverse.
      const failure = {mode:"privacy_group_error", serial, profile:user, digest, rollback,
        failed:request.package, uncertain:attempted, reason:String(error),
        completed:completed.map(p=>p.package), restored:[], unresolved:[]};
      for (const p of [...completed].reverse()) {
        if (rollback) break; // never re-restrict access on a failed restore
        try {
          io.check();
          const reverse = {package:p.package,user,preset,rollback:true};
          const undo = await io.run(reverse);
          if (!p.identity || !undo.digest || !undo.rollback || undo.package !== p.package ||
              undo.profile !== user || undo.policy !== p.policy ||
              undo.from !== p.to || undo.to !== p.from ||
              JSON.stringify(undo.identity) !== JSON.stringify(p.identity))
            throw Error("Rollback target changed");
          io.check();
          const result = await io.run(reverse,undo.digest);
          if (!result.verified || result.digest !== undo.digest) throw Error("Unverified rollback");
          failure.restored.push(p.package);
        } catch (e) {
          failure.unresolved.push({package:p.package,reason:String(e)});
        }
      }
      throw JSON.stringify(failure);
    }
  }
  return {...plan,plans:completed,verified:true};
}
if (typeof module !== "undefined") module.exports = privacyGroup;
