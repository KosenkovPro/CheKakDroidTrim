const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const ctx = vm.createContext({});
vm.runInContext(
  fs.readFileSync(require.resolve("../ui/diagnostics.js"), "utf8"),
  ctx,
);
const secret = "org.private.example";
const generate = (events, issues = [], adb = "adb") =>
  JSON.parse(
    JSON.stringify(
      ctx.shareableDiagnostics(
        "1.6.1",
        adb,
        {
          sdk: 36,
          users: [{ id: 10, counts: [3, 2, 2, 0], issues, name: secret }],
        },
        events,
        "device-a",
      ),
    ),
  );
test("only fixed command labels and error categories leave the device log", () => {
  const commands = [
    "APK 1/5 · " + secret,
    "shell pm path " + secret,
    "shell dumpsys package " + secret,
    "shell cmd appops get " + secret,
    "pull /data/" + secret,
    "disconnect 192.0.2.1:5555",
    "shell settings get secure " + secret,
    "unknown " + secret,
  ];
  const events = commands.map((stage) => ({
    time: 7,
    serial: "device-a",
    entry: {
      stage,
      status: secret,
      warning: secret,
      code: -1,
      ms: 12,
      lines: 5,
    },
  }));
  events.push({ serial: "device-b", entry: { stage: "devices" } });
  const result = generate(
    events,
    [
      "pm list packages -s -u --user 10: denied",
      "pm list packages -s: " + secret,
      secret,
    ],
    "Android Debug Bridge version 1.0.41\nInstalled as /" + secret,
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|device-a|device-b|192\.0\.2/,
  );
  assert.equal(result.adb, "Android Debug Bridge version 1.0.41");
  assert.deepEqual(result.profiles[0].issues, [
    "pm list packages: denied",
    "pm list packages: other",
    "other",
  ]);
  assert.deepEqual(
    result.safe.map((r) => r[1]),
    [
      "APK 1/5",
      "shell pm path",
      "shell dumpsys package",
      "shell cmd appops",
      "pull",
      "disconnect",
      "shell settings",
      "other",
    ],
  );
  assert.deepEqual(result.safe[0], [7, "APK 1/5", 12, -1, 5, "other", true]);
  assert.equal(events[0].entry.status, secret);
});
test("local transfer progress and malformed numeric fields", () => {
  const result = generate(
    [
      {
        time: 5,
        serial: "",
        entry: { stage: "choose", status: "cancelled", ms: 90 },
      },
      {
        time: secret,
        entry: {
          ms: secret,
          status: "ADB: " + secret,
          code: secret,
          lines: secret,
        },
      },
    ],
    [],
    "Android Debug Bridge " + secret,
  );
  assert.equal(result.adb, null);
  assert.deepEqual(result.safe, [
    [5, "choose", 90, null, null, "cancelled", false],
    [null, null, null, null, null, "ADB", false],
  ]);
});
