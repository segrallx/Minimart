"""提供本机完整疗养试玩，扩大资源冷加载连接队列并沿用项目无缓存服务。"""

from functools import partial

from preview_lan import GameHandler, GameServer, WEB


class ClinicTrialServer(GameServer):
    """足够的待接连接容量让多模型并发请求完整抵达，避免默认小队列重置连接。"""

    request_queue_size = 128


if __name__ == "__main__":
    if not (WEB / "clinic-trial.html").is_file():
        raise SystemExit("请先构建并运行 scripts/prepare_egypt_clinic_trial.mjs")

    server = ClinicTrialServer(("127.0.0.1", 8511), partial(GameHandler, directory=str(WEB)))
    print("疗养试玩：http://127.0.0.1:8511/clinic-trial.html", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
