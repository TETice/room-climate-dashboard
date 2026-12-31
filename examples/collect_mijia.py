#!/usr/bin/env python3
"""每 15 分钟读一次米家除湿机温湿度，上报到看板。

数据源：mijiaAPI（https://github.com/Do1e/mijia-api），扫码登录米家账号。
登录态 auth.json 等同账号钥匙：只存自己机器上，绝不提交进任何仓库、绝不外发。

用法：
  pip install mijiaAPI   # 或按上游 README 从源码装
  python collect_mijia.py --login          # 首次扫码登录（本人在场）
  DASHBOARD_URL=http://localhost:3100 python collect_mijia.py   # 读一次并上报

定时：crontab 每 15 分钟跑一次，或让你的 Muse 建一个每 15 分钟的定时任务调用本脚本。
上报口径：主数据以除湿机实时读数为准；温湿度计离线旧值不作主数据。
读不到时上报 null + error，看板曲线留缺口、不补假点。
"""
import argparse
import json
import os
import sys
import urllib.request
from pathlib import Path

AUTH_PATH = Path(os.environ.get("MIJIA_AUTH", Path.home() / ".mijia" / "auth.json"))
DASHBOARD_URL = os.environ.get("DASHBOARD_URL", "http://localhost:3100")
REPORT_TOKEN = os.environ.get("REPORT_TOKEN", "")


def report(payload: dict) -> None:
    req = urllib.request.Request(
        DASHBOARD_URL.rstrip("/") + "/api/readings",
        data=json.dumps(payload).encode(),
        headers={"content-type": "application/json", **({"x-report-token": REPORT_TOKEN} if REPORT_TOKEN else {})},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        print(resp.status, resp.read().decode())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--login", action="store_true", help="扫码登录米家（本人在场）")
    args = ap.parse_args()
    from mijiaAPI import mijiaAPI, mijiaDevice  # 上游包名以其 README 为准

    api = mijiaAPI(str(AUTH_PATH))
    if args.login:
        api.login()
        print(f"登录态已存 {AUTH_PATH}，不要外发。")
        return 0
    try:
        devices = api.get_devices_list()
        target = next(d for d in devices if "derh" in d.get("model", "") or "除湿" in d.get("name", ""))
        dev = mijiaDevice(api, did=target["did"])
        report({
            "source": "dehumidifier",
            "humidity": dev.get_property("relative-humidity"),
            "temperature": dev.get_property("temperature"),
            "on": dev.get_property("on-2"),
            "mode": dev.get_property("mode-2"),  # 0 智能 / 1 睡眠 / 2 干衣
            "targetHumidity": dev.get_property("target-humidity"),
        })
    except Exception as exc:  # 读不到就如实上报缺口
        report({"source": "dehumidifier", "humidity": None, "temperature": None, "error": str(exc)[:200]})
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
