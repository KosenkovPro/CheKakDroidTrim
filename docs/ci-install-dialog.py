"""Exercise the installed Linux UI only inside the disposable GitHub runner."""
from collections import deque
import json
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


def review(pid, operation, report):
    assert os.environ["GITHUB_ACTIONS"] == "true"
    assert os.environ["RUNNER_ENVIRONMENT"] == "github-hosted"
    assert os.environ["TRIM_HOSTED_INSTALL"] == "1"
    assert os.environ["TRIM_FULL_TEST"] == "emulator-5584"
    assert Path(f"/proc/{pid}/exe").resolve() == Path("/usr/bin/CheKakDroidTrim")
    assert Path(f"/proc/{pid}/cmdline").read_bytes() == b"/usr/bin/CheKakDroidTrim\0--mcp\0"
    assert Path(f"/proc/{pid}/stat").read_text().split()[3] == str(os.getppid())
    required = ["MCP", "emulator-5584", "#0", "com.android.egg"]
    if operation == "reboot":
        assert report == {}
        required = ["MCP", "emulator-5584", "12"]
        labels = ("Подтвердить", "Confirm")
    elif operation == "apply":
        assert re.fullmatch(r"[a-f0-9]{64}", report["digest"])
        required.append(report["digest"])
        # This tester can advance to review only. Never accept clear/remove.
        labels = ("Далее", "Next")
    elif operation == "privacy_profile":
        assert report["package"] == "com.android.egg" and report["profile"] == 0
        assert report["preset"] == "background" and report["setting"] == "RUN_ANY_IN_BACKGROUND"
        assert re.fullmatch(r"[a-f0-9]{64}", report["digest"])
        mode = "allow" if report["rollback"] else "ignore"
        required.extend([f"cmd appops set --user 0 com.android.egg RUN_ANY_IN_BACKGROUND {mode}", report["digest"]])
        labels = ("Подтвердить", "Confirm")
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
                texts, actions = [node.description or ""], []
                for item in walk(node):
                    texts.append(item.name or "")
                    if "Text" in item.get_interfaces():
                        texts.append(item.queryText().getText(0, -1))
                    if item.getRole() == spi.ROLE_PUSH_BUTTON and item.name in labels:
                        actions.append(item)
                text = " ".join(" ".join(texts).split())
                assert all(field in text for field in required), "Unexpected dialog contents"
                assert len(actions) == 1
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
