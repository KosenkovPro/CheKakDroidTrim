"""Exercise the installed Linux UI only inside the disposable GitHub runner."""
from collections import deque
import hashlib
import json
import secrets
import subprocess
import os
from pathlib import Path
import re
import sys
import time

import pyatspi as spi


def walk(root):
    queue = deque([root])
    while queue:
        node = queue.popleft()
        if node is not None:
            yield node
            queue.extend(node)


def fill_passwords(pid, fields, secret):
    # WebKitGTK exposes password fields as components, without EditableText.
    # Only use the private Xvfb display of the guarded hosted job.
    assert re.fullmatch(r":[0-9]+", os.environ["DISPLAY"])
    assert re.fullmatch("[0-9a-f]{48}", secret)
    windows = subprocess.check_output(["xdotool", "search", "--onlyvisible", "--pid", str(pid)],
                                      text=True, timeout=3).split()
    window, = windows
    subprocess.run(["xdotool", "windowfocus", "--sync", window], check=True, timeout=4)
    for index, field in enumerate(fields):
        # The application focuses the first input after opening the modal.
        if index:
            subprocess.run(["xdotool", "key", "Tab"], check=True, timeout=3)
        time.sleep(.25)
        if not field.getState().contains(spi.STATE_FOCUSED):
            rect = field.queryComponent().getExtents(spi.DESKTOP_COORDS)
            x, y = rect.x + rect.width // 2, rect.y + rect.height // 2
            assert rect.width > 0 and rect.height > 0 and 0 <= x < 1440 and 0 <= y < 1000
            subprocess.run(["xdotool", "mousemove", str(x), str(y), "click", "1"], check=True, timeout=3)
            time.sleep(.2)
        focused = subprocess.check_output(["xdotool", "getwindowfocus", "-f"], text=True, timeout=3)
        assert int(focused) == int(window)
        subprocess.run(["xdotool", "type", "--delay", "8", "--file", "-"],
                       input=secret, text=True, check=True, timeout=5)


def select_fixture(report):
    """Use only the isolated GTK portal and the just-pulled emulator fixture."""
    fixture = Path(os.environ["XDG_DATA_HOME"]) / "fixture.apk"
    assert fixture.parent.parent == Path(os.environ["RUNNER_TEMP"])
    assert re.fullmatch("trim-install[.][a-zA-Z0-9]{8}", fixture.parent.name)
    assert fixture.resolve() == fixture
    assert hashlib.sha256(fixture.read_bytes()).hexdigest() == report["digest"]
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        for proc in Path("/proc").glob("[0-9]*/exe"):
            try:
                if proc.readlink().name != "xdg-desktop-portal-gtk":
                    continue
            except OSError:
                continue
            found = subprocess.run(["xdotool", "search", "--onlyvisible", "--pid", proc.parent.name],
                                   capture_output=True, text=True, timeout=3).stdout.split()
            if len(found) != 1:
                continue
            window, = found
            def command(*args):
                subprocess.run(["xdotool", *args], check=True, timeout=5)
            command("windowfocus", "--sync", window)
            time.sleep(.5)
            command("key", "ctrl+l")
            time.sleep(.4)
            command("key", "ctrl+a")
            command("type", "--delay", "8", str(fixture))
            time.sleep(.5)
            command("key", "Return")
            return
        time.sleep(.25)
    raise RuntimeError("GTK portal picker unavailable")


def review(pid, operation, report):
    assert os.environ["GITHUB_ACTIONS"] == "true"
    assert os.environ["RUNNER_ENVIRONMENT"] == "github-hosted"
    assert os.environ["TRIM_HOSTED_INSTALL"] == "1"
    assert os.environ["TRIM_FULL_TEST"] == "emulator-5584"
    assert Path(f"/proc/{pid}/exe").resolve() == Path("/usr/bin/CheKakDroidTrim")
    assert Path(f"/proc/{pid}/cmdline").read_bytes() == b"/usr/bin/CheKakDroidTrim\0--mcp\0"
    assert Path(f"/proc/{pid}/stat").read_text().split()[3] == str(os.getppid())
    required = ["MCP", "emulator-5584", "#0", "com.android.egg"]
    if operation == "inspect_archive":
        return select_fixture(report)
    if operation == "archive_transfer":
        assert report["package"] == "com.android.egg" and report["user"] == 0
        exporting = report["action"] == "export"
        assert exporting or report["action"] == "import"
        token = report["archiveId" if exporting else "transferId"]
        assert re.fullmatch(r"[0-9]+" if exporting else r"[a-f0-9]{32}", token)
        required.append(token)
        labels = ("Экспорт", "Export") if exporting else ("Импорт", "Import")
    elif operation == "reboot":
        assert report == {}
        required = ["MCP", "emulator-5584", "12"]
        labels = ("Подтвердить", "Confirm")
    elif operation in ("fixture-clear", "fixture-remove"):
        assert report == {"user": 0, "package": "com.android.egg"}
        assert os.environ["GITHUB_REPOSITORY"] == "KosenkovPro/CheKakDroidTrim"
        assert os.environ["TRIM_FIXTURE"] == "Api36-egg"
        required.append("#0 com.android.egg")
        labels = ("Стереть данные", "Erase data") if operation == "fixture-clear" else ("Удалить", "Remove")
    elif operation == "apply":
        assert re.fullmatch(r"[a-f0-9]{64}", report["digest"])
        required.append(report["digest"])
        if "to" in report:
            assert report["to"] in ("Enabled", "Disabled")
            command = "enable" if report["to"] == "Enabled" else "disable-user"
            required.append(f"pm {command} --user 0 com.android.egg")
            labels = ("Применить", "Apply")
        else:
            # First step only. The disposable fixture has its own second-stage check.
            labels = ("Далее", "Next")
    elif operation == "privacy_profile" and report.get("mode") == "privacy_group":
        assert report["profile"] == 0 and report["preset"] == "background"
        assert [p["package"] for p in report["plans"]] == ["com.android.egg", "com.android.dreams.basic"]
        assert re.fullmatch(r"[a-f0-9]{64}", report["digest"])
        required.extend([report["digest"], "com.android.dreams.basic", "RUN_ANY_IN_BACKGROUND"])
        labels = ("Подтвердить", "Confirm")
    elif operation == "privacy_profile":
        assert report["package"] == "com.android.egg" and report["profile"] == 0
        assert report["preset"] == "background" and report["setting"] == "RUN_ANY_IN_BACKGROUND"
        assert re.fullmatch(r"[a-f0-9]{64}", report["digest"])
        mode = "allow" if report["rollback"] else "ignore"
        required.extend([f"cmd appops set --user 0 com.android.egg RUN_ANY_IN_BACKGROUND {mode}", report["digest"]])
        labels = ("Подтвердить", "Confirm")
    elif operation == "guardedRemove":
        assert report == {"to":"Uninstalled"} and os.environ["TRIM_FIXTURE"] == "Api36-egg"
        labels = ("Отмена", "Cancel")
    elif operation in ("wizardTarget", "wizardRisk", "wizardBackup"):
        assert report["to"] in ("Disabled","Uninstalled") and os.environ["TRIM_FIXTURE"] == "Api36-egg"
        if operation == "wizardBackup":
            required.extend(["#0 → " + report["to"], "APK"])
            labels = ("Сохранить и отключить", "Back up and disable")
        else:
            labels = ("Далее", "Next")
    elif operation == "safe_apply":
        assert report == {}
        required.append("#0 → Disabled")
        labels = ("Подтвердить", "Confirm")
    elif operation == "emergency_restore":
        assert report["snapshot"]
        required.extend(["#0 → Enabled", report["snapshot"]])
        labels = ("Подтвердить", "Confirm")
    elif operation == "backup_apk":
        assert report == {}
        required.append("APK → PC")
        labels = ("Подтвердить", "Confirm")
    else:
        assert operation == "install_apk"
        assert report["package"] == "com.android.egg" and report["targetUser"] == 0
        assert report["otherProfiles"] == {"10": "Enabled"}
        assert report["profileIdentity"] == "matched"
        assert re.fullmatch(r"[0-9]+", report["archiveId"])
        assert report["signers"] and all(re.fullmatch(r"[a-f0-9]{64}", s) for s in report["signers"])
        required.extend(["ID " + report["archiveId"], str(report["versionCode"]), "#10", *report["signers"]])
        labels = ("Установить", "Install")
    desktop = spi.Registry.getDesktop(0)
    deadline = time.monotonic() + 18
    seen = set()
    while time.monotonic() < deadline:
        for app in desktop:
            seen.add((app.name, app.get_process_id()))
            if app.get_process_id() != pid:
                continue
            for node in walk(app):
                if node.getRole() != spi.ROLE_DIALOG:
                    continue
                seen.add(("dialog", node.name))
                texts, actions, passwords = [node.description or ""], [], []
                for item in walk(node):
                    texts.append(item.name or "")
                    if item.getRole() == spi.ROLE_PASSWORD_TEXT:
                        passwords.append(item)
                        continue
                    if "Text" in item.get_interfaces():
                        texts.append(item.queryText().getText(0, -1))
                    if item.getRole() == spi.ROLE_PUSH_BUTTON and item.name in labels:
                        actions.append(item)
                text = " ".join(" ".join(texts).split())
                assert all(field in text for field in required), "Unexpected dialog contents"
                assert len(actions) == 1
                if operation.startswith("fixture-"):
                    assert set(re.findall(r"#\d+ [\w.]+", text)) == {"#0 com.android.egg"}
                if operation == "archive_transfer":
                    assert len(passwords) == (2 if exporting else 1)
                    # Keep this one-time lab secret out of the MCP stream and logs.
                    key = Path(os.environ["XDG_DATA_HOME"]) / "test-secret"
                    if exporting:
                        with key.open("x", encoding="ascii") as output:
                            output.write(secrets.token_hex(24))
                    secret = key.read_text(encoding="ascii")
                    fill_passwords(pid, passwords, secret)
                    if not exporting:
                        key.unlink()
                else:
                    assert not passwords
                button = actions[0]
                assert button.getState().contains(spi.STATE_ENABLED)
                label = button.name
                assert button.queryAction().doAction(0)
                print("PASS local WebKitGTK dialog", operation, label)
                return
        time.sleep(0.25)
    raise RuntimeError(f"No matching application dialog: {seen}")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Checks must be enabled")
    review(int(sys.argv[1]), sys.argv[2], json.load(sys.stdin))
