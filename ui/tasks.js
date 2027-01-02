"use strict";
const taskTools = new Set([
  "performance",
  "privacy_watch",
  "compare_packages",
  "profile_dependencies",
  "package_links",
  "dependency_tree",
  "dependency_paths",
  "graph",
  "privacy_report",
  "dex_scan",
  "apk_manifest",
  "apk_components",
  "predict_impact",
  "simulate_removal",
  "validate_plan",
  "system_health",
  "oem_audit",
  "decompile_dex",
  "dex_compare",
  "dex_classes",
  "dex_methods",
  "dex_references",
  "apk_certificates",
  "apk_resources",
]);
class SessionTasks {
  constructor() {
    this.entries = new Map();
  }
  prune() {
    const time = Date.now();
    for (const [id, t] of this.entries)
      if (t.state.status !== "working" && time >= t.expires)
        this.entries.delete(id);
  }
  create(name, ttl, client) {
    this.prune();
    const limit = 12;
    const owned = [...this.entries.values()].filter((t) => t.client === client);
    if (owned.length >= limit) {
      if (client) throw Error("Task storage full");
      this.entries.delete(owned[0].state.taskId);
    }
    const taskId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    ttl = Math.max(1000, Math.min(1800000, ttl ?? 300000));
    let resolve;
    const done = new Promise((r) => (resolve = r));
    const state = {
      taskId,
      status: "working",
      statusMessage: name,
      createdAt,
      lastUpdatedAt: createdAt,
      ttl,
      pollInterval: 500,
    };
    const t = {
      state,
      client,
      done,
      resolve,
      name,
      expires: Date.now() + ttl,
      waiters: 0,
    };
    this.entries.set(taskId, t);
    return t;
  }
  get(id, clientOnly = true) {
    this.prune();
    const entry = this.entries.get(id);
    return entry && (!clientOnly || entry.client) ? entry : null;
  }
  list(clientOnly = true) {
    this.prune();
    return [...this.entries.values()]
      .filter((t) => !clientOnly || t.client)
      .map((t) => ({ ...t.state }))
      .reverse();
  }
  finish(t, status, value) {
    if (t.state.status !== "working") return false;
    const text = JSON.stringify(value ?? null);
    t.state.status = status;
    t.state.statusMessage = t.name;
    t.expires = Math.max(t.expires, Date.now() + 1000);
    t.state.lastUpdatedAt = new Date().toISOString();
    t.result = {
      content: [{ type: "text", text }],
      isError: status !== "completed",
      _meta: {
        "io.modelcontextprotocol/related-task": { taskId: t.state.taskId },
      },
    };
    t.resolve(t.result);
    return true;
  }
}
const sessionTasks = new SessionTasks();
if (typeof window !== "undefined") {
  setInterval(() => {
    const count = sessionTasks.entries.size;
    sessionTasks.prune();
    if (count !== sessionTasks.entries.size) updateSessionPanel();
  }, 1000);
}
function taskProgress(message) {
  const t = activeSessionTask;
  if (t?.state.status !== "working") return;
  t.state.statusMessage = t.name + " · " + String(message).slice(0, 160);
  t.state.lastUpdatedAt = new Date().toISOString();
}
function updateSessionPanel() {
  const modal = $("#sessionDialog");
  if (!modal.open) return;
  const region = modal.querySelector("section");
  const scroll = region.scrollTop;
  const output = $("#taskOutput");
  const previous = output?.dataset.task;
  const active = document.activeElement;
  const panel = $("#taskPanel");
  const restore = panel.contains(active);
  panel.innerHTML = sessionTaskPanel();
  const expired = previous && !sessionTasks.get(previous, false);
  if (expired) {
    output.hidden = true;
    output.textContent = "";
    delete output.dataset.task;
  }
  if (restore || (expired && active === output)) {
    const target = [...panel.querySelectorAll("button")].find(
      (button) => button.dataset.do === active.dataset.do,
    );
    (target || modal.querySelector("[data-do=sessionClose]")).focus();
  } else if (active === output) {
    output.scrollIntoView({ block: "nearest" });
  } else {
    region.scrollTop = scroll;
  }
}
let activeSessionTask = null;
function taskStatusLabel(status) {
  return {
    working: T("Выполняется", "Working"),
    completed: T("Готово", "Completed"),
    failed: T("Ошибка", "Failed"),
    cancelled: T("Отменено", "Cancelled"),
  }[status];
}
async function trackedAnalysis(name, operation) {
  if (!taskTools.has(name)) return operation();
  if (activeSessionTask) throw "busy";
  const t = sessionTasks.create(name, undefined, false);
  activeSessionTask = t;
  try {
    const output = await operation();
    if (stop) throw "cancelled";
    sessionTasks.finish(t, "completed", output);
    return output;
  } catch (e) {
    sessionTasks.finish(
      t,
      stop || String(e) === "cancelled" ? "cancelled" : "failed",
      String(e),
    );
    throw e;
  } finally {
    activeSessionTask = null;
    updateSessionPanel();
  }
}
async function receiveTask(p, first, entry) {
  const waitToken = p.taskMethod === "tasks/result" ? p.deliveryToken : undefined;
  const reply = (result, code = null, terminal = false, id = p.id) =>
    invoke("mcp_task_reply", { id, result, code, terminal, waitToken });
  if (p.taskMethod) {
    if (p.taskMethod === "tasks/list")
      return reply({ tasks: sessionTasks.list() });
    const t = sessionTasks.get(p.taskId);
    if (!t) return reply("Unknown task", -32602);
    if (p.taskMethod === "tasks/get") return reply(t.state);
    if (p.taskMethod === "tasks/cancel") {
      if (!sessionTasks.finish(t, "cancelled", "cancelled"))
        return reply("Task already finished", -32602);
      if (t === activeSessionTask && busy) await action("cancel");
      return reply(t.state);
    }
    if (t.waiters >= 8) return reply("Too many result waiters", -32603);
    t.waiters++;
    const pulse = setInterval(() => {
      if (waitToken) invoke("mcp_waiting", { token: waitToken, id: p.id }).catch(() => {});
    }, 10000);
    try {
      return await reply(await t.done);
    } finally {
      clearInterval(pulse);
      t.waiters--;
    }
  }
  if (mcpActive !== null) return reply("Busy", -32603);
  const owner = Symbol("task");
  mcpActive = owner;
  let t;
  try {
    await first;
    if (busy || $("dialog").open || activeSessionTask)
      return reply("Busy", -32603);
    t = sessionTasks.create(p.name, p.task.ttl, true);
    await reply({ task: { ...t.state } });
    if (t.state.status === "working") {
      try {
        if (busy || $("dialog").open || activeSessionTask) throw Error("Busy");
        activeSessionTask = t;
        const value = await mcpTool(p.name, p.args);
        sessionTasks.finish(t, "completed", value);
      } catch (e) {
        sessionTasks.finish(
          t,
          String(e) === "cancelled" ? "cancelled" : "failed",
          String(e),
        );
      }
    }
    if (p.cliTask) await reply(t.result, null, true, 2);
  } catch (e) {
    if (t) sessionTasks.finish(t, "failed", String(e));
    return reply(String(e), -32603);
  } finally {
    if (entry && t) entry.state=t.state.status;
    if (t && activeSessionTask === t) activeSessionTask = null;
    if (mcpActive === owner) mcpActive = null;
    updateSessionPanel();
  }
}
function sessionTaskPanel() {
  const tasks = sessionTasks.list(false);
  return (
    '<h3 id="taskHeading">' +
    T("Задачи сеанса", "Session tasks") +
    "</h3><p>" +
    T(
      "Результаты хранятся в памяти этого окна до истечения срока или закрытия. Отмена не откатывает уже выполненные действия.",
      "Results stay in this window until expiry or close. Cancellation does not undo completed work.",
    ) +
    "</p>" +
    (tasks.length
      ? tasks
          .map((s) => {
            const t = sessionTasks.get(s.taskId, false);
            if (!t) return "";
            return (
              '<div class="row" role="group" aria-label="' +
              esc(
                [
                  t.name,
                  taskStatusLabel(s.status),
                  t.client ? "MCP" : "UI",
                  s.taskId,
                ].join(" · "),
              ) +
              '"><strong>' +
              esc(t.name) +
              "</strong><span>" +
              taskStatusLabel(s.status) +
              "</span><small>" +
              (t.client ? "MCP" : "UI") +
              " · " +
              esc(new Date(s.createdAt).toLocaleTimeString()) +
              " · " +
              esc(s.taskId) +
              "</small>" +
              (t.result
                ? btn(
                    "sessionResult:" + s.taskId,
                    T("Результат", "Result"),
                    "outline",
                  )
                : btn(
                    "sessionCancel:" + s.taskId,
                    T("Остановить", "Stop"),
                    "outline",
                  )) +
              "</div>"
            );
          })
          .join("")
      : T("Задач пока нет", "No tasks yet"))
  );
}
function showSessionTasks(id) {
  const modal = $("#sessionDialog");
  if (!id) {
    const region = modal.querySelector("section");
    region.innerHTML =
      '<section id="taskPanel">' +
      sessionTaskPanel() +
      '</section><pre hidden tabindex="0" id="taskOutput"></pre>';
    region.tabIndex = 0;
    region.setAttribute("aria-label", T("Список задач", "Task list"));
    modal.setAttribute("aria-labelledby", "taskHeading");
    if (!modal.open) {
      modal.showModal();
      region.scrollTop = 0;
    }
    return;
  }
  const result = sessionTasks.get(id, false)?.result;
  const output = $("#taskOutput");
  output.hidden = false;
  output.setAttribute("aria-label", T("Результат задачи", "Task result"));
  output.setAttribute("role", "region");
  output.dataset.task = id;
  output.textContent = result
    ? JSON.stringify(JSON.parse(result.content[0].text), null, 2)
    : T("Срок хранения истёк", "Result expired");
  output.scrollTop = 0;
  output.focus();
}
if (typeof module !== "undefined") module.exports = { SessionTasks, taskTools };
