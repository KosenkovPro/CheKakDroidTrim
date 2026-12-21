"""Controlled loopback traffic between the disposable Api36 AVD and host."""
import socket
import threading
import time
import json
import statistics
import subprocess

SERIAL = "emulator-5584"
PACKAGE = "com.android.vending"


def adb(*args):
    return subprocess.check_output(["adb", "-s", SERIAL, "shell", *args],
                                   encoding="utf-8", timeout=20).strip()


def guard():
    devices = subprocess.check_output(["adb", "devices"], encoding="utf-8")
    if (devices.strip().splitlines()[1:] != [SERIAL + "\tdevice"]
            or adb("getprop", "ro.kernel.qemu") != "1"
            or adb("getprop", "ro.boot.qemu.avd_name") != "Api36"
            or adb("getprop", "ro.build.version.sdk") != "36"
            or adb("getprop", "sys.boot_completed") != "1"
            or adb("pm", "list", "users").count("UserInfo{") != 1):
        raise SystemExit("Expected only the disposable Api36 AVD with a single user")


def call(action, **args):
    guard()
    payload = dict(serial=SERIAL, action=action, **args)
    result = subprocess.check_output(["target/lab.exe", "--call", "performance",
                                      json.dumps(payload)], timeout=90)
    return json.loads(result)


def counters():
    rows = [line.split()[1:] for line in adb("cat", "/proc/net/dev").splitlines()
            if ":" in line and not line.strip().startswith("lo:")]
    return [sum(int(row[i]) for row in rows) for i in (0, 8)]


guard()
if any(adb("settings get global " + key) != "0" for key in ("wifi_on", "mobile_data")):
    raise SystemExit("Expected Wi-Fi and mobile data off")
try:
    adb("svc wifi enable")
    for _ in range(30):
        if "wlan0" in adb("ip route"):
            break
        time.sleep(1)
    else:
        raise RuntimeError("No Wi-Fi route")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        listener.settimeout(12)
        port = listener.getsockname()[1]
        command = f"dd if=/dev/zero bs=8192 count=2048 2>/dev/null | nc -w 40 10.0.2.2 {port} >/dev/null"
        client = subprocess.Popen(["adb", "-s", SERIAL, "shell", command])
        try:
            conn, _ = listener.accept()
            with conn:
                conn.settimeout(4)
                stop = threading.Event()
                def echo():
                    while not stop.is_set():
                        data = conn.recv(16384)
                        if not data:
                            return
                        conn.sendall(bytes(len(data)))
                        time.sleep(.025)
                worker = threading.Thread(target=echo)
                start = counters()
                worker.start()
                try:
                    result = call("record", package=PACKAGE, user=0, samples=4, intervalMs=1000)
                    end = counters()
                finally:
                    stop.set()
                    worker.join(10)
        finally:
            try:
                client.wait(timeout=5)
            except subprocess.TimeoutExpired:
                client.kill()
                client.wait()
    for i, key in enumerate(("rxKiBs", "txKiBs")):
        rate = statistics.median(row["metrics"][key] for row in result["samples"])
        delta = end[i] - start[i]
        print(key, rate, "counter delta bytes", delta)
        assert rate > 100 and delta > 512 * 1024
finally:
    guard()
    adb("svc wifi disable")
    for _ in range(15):
        if adb("settings get global wifi_on") == "0":
            break
        time.sleep(1)
    else:
        raise RuntimeError("Failed to restore Wi-Fi")
