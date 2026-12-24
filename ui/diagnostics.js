"use strict";

// Progress and inventory errors can include arbitrary text from a device.
// Construct the shared report from known fields, never from a scrubbed command.
function shareableDiagnostics(version, adb, device, events, serial) {
  const number = (v) => (Number.isSafeInteger(v) ? v : null);
  const statuses = new Set([
    "ok",
    "running",
    "waiting",
    "cancelled",
    "timeout",
    "failed",
    "error",
    "exception",
    "failure",
    "unsupported",
    "denied",
    "not found",
    "offline",
    "unauthorized",
    "sample",
    "scan",
    "empty",
    "malformed",
  ]);
  function category(value) {
    if (value == null) return null;
    if (statuses.has(value)) return value;
    return String(value).startsWith("ADB:") ? "ADB" : "other";
  }
  function stage(value) {
    if (!value) return null;
    const batch = /^(APK|Performance) [0-9]+\/[0-9]+(?= |$)/.exec(value);
    if (batch) return batch[0];
    const command =
      /^(?:shell )?(?:pm list packages|pm list users|pm enable|pm disable-user|pm uninstall|pm clear|pm path|cmd package|cmd appops|am force-stop|dumpsys package|dumpsys|settings|getprop|logcat|ps|cat|base64|version|devices|connect|disconnect|pair|mdns|install-multiple|install|pull|reboot|prepare|lock|stage|verify|encrypt|choose|open|unlock|unpack|metadata|store)(?= |$)/.exec(
        value,
      );
    return command ? command[0] : "other";
  }
  const safe = events
    .filter((v) => !v.serial || v.serial === serial)
    .map(({ time, entry: e }) => [
      number(time),
      stage(e.stage),
      number(e.ms),
      number(e.code),
      number(e.lines),
      category(e.status),
      !!e.warning,
    ]);
  return {
    version,
    adb:
      /^Android Debug Bridge version [0-9]+(?:\.[0-9]+){1,3}(?=\s|$)/.exec(
        adb,
      )?.[0] ?? null,
    sdk: number(device?.sdk),
    profiles: device?.users.map((u) => ({
      id: number(u.id),
      counts: u.counts.map(number),
      issues: u.issues.map((issue) => {
        const match =
          /^pm list packages -s(?: -[ued])?(?: --user [0-9]+)?: (.+)$/.exec(
            issue,
          );
        return match ? "pm list packages: " + category(match[1]) : "other";
      }),
    })),
    safe,
  };
}
