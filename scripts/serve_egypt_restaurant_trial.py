"""使用足够的并发连接队列提供本机餐馆试玩，避免冷加载资源时连接被重置。"""

from functools import partial

from preview_lan import GameHandler, GameServer, WEB


class RestaurantTrialServer(GameServer):
    """复用现有无缓存静态服务，将完整关卡冷加载需要的待接连接容量提高到128。"""

    request_queue_size = 128


if __name__ == "__main__":
    if not (WEB / "restaurant-trial.html").is_file():
        raise SystemExit("请先构建并运行 scripts/prepare_egypt_restaurant_trial.mjs")

    server = RestaurantTrialServer(("127.0.0.1", 8499), partial(GameHandler, directory=str(WEB)))
    print("餐馆试玩：http://127.0.0.1:8499/restaurant-trial.html", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
