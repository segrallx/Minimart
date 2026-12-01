"""从两家原场景的真实激活引用和进度 CSV 生成可追溯的建设契约。"""

from __future__ import annotations

import argparse
import csv
import io
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
AUDIT = ROOT / "fidelity-audit/reference-stores"
ARCHIVE = Path.home() / "Documents/ChatGPT/rok/outputs/minimart-all/工作资料/关卡语义核对"
WORKERS = {
    "WorkerCashierController",
    "PlayerWorkerAgentController",
    "PlayerWorkerFarmController",
    "PlayerWorkerChefController",
}
MATS = {
    "MatActivateController",
    "MatSpecialConditionActivateController",
    "MatUnlockUpgradeController",
}


def read_json(path):
    """读取明确的原始证据或经营定义，损坏和缺失输入必须报错。"""
    return json.loads(Path(path).read_text())


def local_ref(data, field):
    """仅解析同场景指针，外部资源引用不能冒充当前对象编号。"""
    value = data.get(field) or {}
    return value.get("m_PathID", 0) if value.get("m_FileID", 0) == 0 else 0


class ProgressionContext:
    """将原场景节点、业务组件和本地设施身份关联，禁止按别店坐标补全。"""

    def __init__(self, source, rows, facilities):
        """建立本场景唯一索引，并保留原层级顺序用于顾客激活槽分配。"""
        self.nodes = {int(key): value for key, value in source["nodes"].items()}
        self.by_go = {node["go_id"]: node for node in self.nodes.values()}
        self.rows = rows
        self.by_component = {row["id"]: row for row in rows}
        self.by_node = defaultdict(list)
        for row in rows:
            self.by_node[row["node"]].append(row)
        self.root = next(node for node in self.nodes.values() if node["name"] == "PROGRESS MANAGER")
        self.roots = {self.nodes[key]["name"]: self.nodes[key] for key in self.root["children"]}
        self.facilities = facilities
        self.station_by_name = {
            station["sourcePath"].split("/")[-1]: station for station in facilities
        }
        self.station_by_component = {
            station["sourceComponentId"]: station for station in facilities
        }
        self.worker_by_name = {row["name"]: row for row in rows if row["class"] in WORKERS}
        self.worker_by_go = {
            self.nodes[row["node"]]["go_id"]: row for row in self.worker_by_name.values()
        }

    def point(self, node):
        """保留原世界高度与逻辑 Z，作者入口会在生成 Creator 节点时反转 Z。"""
        x, y, z = node["world_pos"]
        return {"x": x, "y": y, "z": z}

    def worker_job(self, worker, common):
        """按原岗位职责和显式货源建立招聘，不把厨师和农工当普通上架员。"""
        data = worker["data"]
        role = (
            "cashier"
            if worker["class"] == "WorkerCashierController"
            else "shelf"
            if worker["class"] == "PlayerWorkerAgentController"
            else "feed"
        )
        spawn = self.nodes.get(local_ref(data, "workerSpawnPointTransform"))
        spawn = spawn or self.nodes[worker["node"]]
        job = {
            **common,
            "id": worker["name"],
            "role": role,
            "spawnPoint": self.point(spawn),
            "nativeWorkerName": worker["name"],
            "sourceWorkerComponentId": worker["id"],
            "workerSourceComponentId": worker["id"],
        }
        worker_root = self.nodes[worker["node"]]
        animator_nodes = [
            node
            for node in self.nodes.values()
            if node["path"].startswith(worker_root["path"] + "/")
            and "Animator" in node.get("component_types", [])
        ]
        if len(animator_nodes) == 1:
            visual_role = animator_nodes[0]["name"].split("_")[-1].lower()
            if visual_role in ["worker1", "worker2", "worker3", "worker4"]:
                job["visualRole"] = visual_role
        if role == "cashier":
            cashier = self.station_by_component.get(local_ref(data, "cashierInstance"))
            if cashier:
                job["cashierStationId"] = cashier["id"]
                job["stations"] = [cashier["id"]]
        else:
            sources = [
                self.station_by_component[ref["m_PathID"]]["id"]
                for ref in data.get("factorySourceList", [])
                if ref["m_PathID"] in self.station_by_component
            ]
            target_field = "shelfList" if role == "shelf" else "factoryDropOffList"
            targets = [
                self.station_by_component[ref["m_PathID"]]["id"]
                for ref in data.get(target_field, [])
                if ref["m_PathID"] in self.station_by_component
            ]
            responsible = data.get("responsibleObjectTypeList", [])
            if responsible and not targets:
                eligible = [
                    station
                    for station in self.facilities
                    if station.get("sourceObjectType") in responsible
                    and (station["kind"] == "shelf" if role == "shelf" else station.get("recipe"))
                ]
                targets = [station["id"] for station in eligible]
                needed = (
                    {station["product"] for station in eligible}
                    if role == "shelf"
                    else {product for station in eligible for product in station.get("recipe", {})}
                )
                sources = [
                    station["id"]
                    for station in self.facilities
                    if station["kind"] != "shelf" and station.get("product") in needed
                ]
            if sources:
                job["sourceStations"] = sources
            if targets:
                job["targetStations"] = targets
                job["stations"] = targets
            if responsible:
                job["responsibleObjectTypes"] = responsible
        return job

    def population(self, events):
        """使用原顾客根节点而非手部 Mat，只有真实激活入边才占用人口名额。"""
        slots = []
        for node in self.nodes.values():
            if not node["name"].startswith("_CustomerAgent_"):
                continue
            triggers = events.get(node["name"], [])
            if not triggers:
                continue
            for trigger in dict.fromkeys(triggers):
                slots.append(
                    {
                        "id": f"native-customer-{node['id']}",
                        "stage": trigger,
                        "initialPosition": self.point(node),
                        "originalName": node["name"],
                        "sourceTransformId": node["id"],
                    }
                )
        return slots


def original_mat_contract(context):
    """按 Store_3 的真实 Mat 激活列表建立或入边，并保留额外全部前置。"""
    mats = [row for row in context.rows if row["class"] in MATS]
    by_go = {context.nodes[row["node"]]["go_id"]: row for row in mats}
    jobs_by_mat = {}
    for row in mats:
        for target in row["data"]["objectToActivateList"]:
            worker = context.worker_by_go.get(target["m_PathID"])
            if worker:
                jobs_by_mat[row["name"]] = worker

    def event_key(mat):
        """将招聘事件转为模拟层显式岗位前缀，建设事件保留原 Mat 名。"""
        worker = jobs_by_mat.get(mat["name"])
        return f"job:{worker['name']}" if worker else mat["name"]

    events = defaultdict(list)
    activation_delays = defaultdict(dict)
    for mat in mats:
        data = mat["data"]
        for index, ref in enumerate(data["objectToActivateList"]):
            target = context.by_go.get(ref["m_PathID"])
            if target:
                events[target["name"]].append(event_key(mat))
                delays = data.get("delayForObjectToActivateList", [])
                if index < len(delays) and delays[index] > 0:
                    activation_delays[target["name"]][event_key(mat)] = delays[index]

    stages, jobs, evidence, highlights = [], [], [], {}
    for mat in mats:
        data = mat["data"]
        node = context.nodes[mat["node"]]
        worker = jobs_by_mat.get(mat["name"])
        common = {
            "id": mat["name"],
            "name": "前往下一家超市" if mat["name"] == "Mat_Activate_NextMart" else mat["name"],
            **context.point(node),
            "cost": data["objectTypeReq"],
            "requires": [
                event_key(context.by_component[ref["m_PathID"]])
                for ref in data.get("matToBeCheckedList", [])
            ],
            "requiresAny": list(dict.fromkeys(events[mat["name"]])),
            "nodeName": mat["name"],
            "sourceComponentId": mat["id"],
            "hasVisualBlockedGround": data.get("hasVisualBlockedGround", False),
        }
        if activation_delays[mat["name"]]:
            common["requiresAnyDelays"] = activation_delays[mat["name"]]
        if worker:
            jobs.append(context.worker_job(worker, common))
        else:
            stations = [
                context.station_by_name[target["name"]]["id"]
                for ref in data["objectToActivateList"]
                if (target := context.by_go.get(ref["m_PathID"]))
                and target["name"] in context.station_by_name
            ]
            stages.append({**common, "stations": stations})
        targets = []
        for field in ("objectToHighlight", "secondObjectToHighlight"):
            target = context.by_go.get(local_ref(data, field))
            if not target:
                continue
            if target["go_id"] in by_go:
                targets.append({"kind": "pad", "id": event_key(by_go[target["go_id"]])})
            elif target["name"] in context.station_by_name:
                targets.append(
                    {"kind": "facility", "id": context.station_by_name[target["name"]]["id"]}
                )
            elif target["name"] in context.worker_by_name:
                targets.append({"kind": "worker", "id": target["name"]})
        if targets:
            highlights[event_key(mat)] = targets
        evidence.append(
            {"mat": mat["name"], "componentId": mat["id"], "targets": data["objectToActivateList"]}
        )
    return stages, jobs, events, highlights, evidence


def csv_progression_contract(context):
    """复现 Store_13 原 CSV 的纵向链与横向分支，标签作用于前一地贴的激活列表。"""
    source = read_json(AUDIT / "store13-progression-source.json")
    table = list(csv.reader(io.StringIO(source["data"]["m_Script"])))
    items = {}
    incoming = defaultdict(list)
    events = defaultdict(list)
    highlights = defaultdict(list)
    customers_root = next(node for node in context.nodes.values() if node["name"] == "CUSTOMERS")
    customer_roots = [
        context.nodes[key]
        for key in customers_root["children"]
        if context.nodes[key]["name"].startswith("_CustomerAgent_")
    ]
    customer_index = 0

    def key(name):
        """岗位使用独立招聘事件，设施和扩建统一使用不会与首店冲突的建设 ID。"""
        return f"job:{name}" if name in context.worker_by_name else f"build-{name}"

    def parse_branch(column, start, parent=None):
        """原 FollowBranch 从分隔列向右找首个非空目标，支链由上一完成目标开放。"""
        nonlocal customer_index
        previous = parent
        result = []
        for row_index in range(start, len(table)):
            row = table[row_index]
            cell = row[column].strip() if column < len(row) else ""
            if not cell:
                break
            if cell.startswith("#"):
                continue
            if cell.startswith("-"):
                break
            parts = [value.strip() for value in cell.split(",")]
            name, tags = parts[0], parts[1:]
            if name == "Name":
                continue
            if name not in context.roots:
                raise ValueError(f"原进度 CSV 的设施不存在：{name}")
            current = key(name)
            if current in items:
                raise ValueError(f"原进度 CSV 重复目标：{name}")
            cost = int(row[column + 1])
            items[current] = {"name": name, "cost": cost, "row": row_index, "column": column}
            if previous:
                incoming[current].append(previous)
                if "Zoom" in tags:
                    highlights[previous].append(
                        {
                            "kind": "worker" if name in context.worker_by_name else "pad",
                            "id": name if name in context.worker_by_name else current,
                        }
                    )
                if "Cust" in tags:
                    if customer_index >= len(customer_roots):
                        raise ValueError("原进度顾客标签超出场景顾客池")
                    events[customer_roots[customer_index]["name"]].append(previous)
                    customer_index += 1
            branch_column = column + 2
            branch_marker = row[branch_column].strip() if branch_column < len(row) else ""
            if branch_marker.startswith("-") and previous:
                next_column = branch_column + 1
                while next_column < len(row) and not row[next_column].strip():
                    next_column += 1
                if next_column < len(row):
                    parse_branch(next_column, row_index, previous)
            previous = current
            result.append(current)
        return result

    parse_branch(0, 1)
    stages, jobs = [], []
    data_items = {row["name"]: row["data"] for row in source["dataItems"]}
    for identity, item in items.items():
        name = item["name"]
        node = context.roots[name]
        data_item = data_items.get(name, {})
        placeholder = context.by_go.get(local_ref(data_item, "matPos"))
        if placeholder:
            position = context.point(placeholder)
        else:
            # 原生成器对机器使用 -2，植物和工人保留零偏移，其余目标使用 -6。
            lower = name.lower()
            offset = (
                -2
                if lower.startswith("machine")
                else 0
                if "plant" in lower or "worker" in lower
                else -6
            )
            matrix = node["world_matrix"]
            position = {
                "x": matrix[0][3] + matrix[0][2] * offset,
                "y": matrix[1][3] + matrix[1][2] * offset,
                "z": matrix[2][3] + matrix[2][2] * offset,
            }
        common = {
            "id": identity,
            "name": "前往下一家超市" if name == "Mat_NextMart" else name,
            **position,
            "cost": item["cost"],
            "requires": [],
            "requiresAny": list(dict.fromkeys(incoming[identity])),
            "nodeName": f"{name}_MatActivate",
            "hasVisualBlockedGround": False,
            "sourceTargetTransformId": node["id"],
            "sourceCsvRow": item["row"],
            "sourceCsvColumn": item["column"],
        }
        if name in context.worker_by_name:
            jobs.append(context.worker_job(context.worker_by_name[name], common))
        else:
            station = context.station_by_name.get(name)
            stages.append({**common, "stations": [station["id"]] if station else []})
        events[name].append(identity)
    evidence = [
        {"target": item["name"], "row": item["row"], "column": item["column"], "cost": item["cost"]}
        for item in items.values()
    ]
    return stages, jobs, events, dict(highlights), evidence


def build_progression_contract(number, source, rows, facilities):
    """返回可直接合并进关卡的原始开局，不为独立试玩静默补钱或预开设施。"""
    context = ProgressionContext(source, rows, facilities)
    stages, jobs, events, highlights, evidence = (
        original_mat_contract(context) if number == 3 else csv_progression_contract(context)
    )
    initial = {
        station["id"]: {
            "active": not bool(events.get(station["sourcePath"].split("/")[-1])),
            "unlocked": not bool(events.get(station["sourcePath"].split("/")[-1])),
        }
        for station in facilities
    }
    visuals = {
        "/" + context.roots[name]["path"].lstrip("/"): {
            "activationStageIds": list(dict.fromkeys(triggers)),
            "initiallyActive": False,
        }
        for name, triggers in events.items()
        if name in context.roots and name not in context.worker_by_name
    }
    stage_for_station = {station: stage["id"] for stage in stages for station in stage["stations"]}
    return {
        "stages": stages,
        "jobs": jobs,
        "initialUnlockedStages": [],
        "customerActivationSlots": context.population(events),
        "initialCash": [],
        "stationInitialStates": initial,
        "visualActivation": visuals,
        "cameraHighlights": highlights,
        "jobUiPrefab": (
            {
                "sourceAsset": "sharedassets4.assets",
                "sourceGameObjectId": 54,
                "sourceComponentId": 102,
                "sourceTransformId": 71,
                "localPosition": {"x": 0.800000011920929, "y": 8, "z": -2},
                "identityWorldTransform": True,
            }
            if number == 13
            else None
        ),
        "completionStageId": "Mat_Activate_NextMart" if number == 3 else "build-Mat_NextMart",
        "upgradeRules": {
            "factories": [
                {"stationId": station["id"], "stageId": stage_for_station[station["id"]]}
                for station in facilities
                if (station.get("recipe") or station["kind"] == "delivery")
                and station["id"] in stage_for_station
            ],
            "workers": [job["id"] for job in jobs if job["role"] != "cashier"],
        },
        "sourceEvidence": evidence,
        "boundaries": [
            "原 RC startingCashAmount=0 且场景没有开局现金；后期店钱包由跨店存档带入。独立试玩需用户显式手动补款。",
            "原机在线 RemoteConfigCache 未在本轮取得，契约恢复 APK 序列化及内置默认分支。",
            "CSV 的 Zoom 标签保留激活引用；镜头运行时序和动态地贴 prefab 视觉尚需逐调用核对。",
        ],
    }


def main():
    """独立生成两店审计契约，正式资源由统一导出器合并，避免双份数据源。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--contracts", type=Path, required=True)
    args = parser.parse_args()
    AUDIT.mkdir(parents=True, exist_ok=True)
    for number, level in [(3, 3), (13, 18)]:
        source = read_json(ARCHIVE / f"level{level:02d}.json")
        rows = read_json(args.contracts / f"level{level}-business.json")
        definition = read_json(
            ROOT / f"cocos-first/assets/resources/mm/store{number:02d}/level-definition.json"
        )
        contract = build_progression_contract(number, source, rows, definition["stations"])
        target = AUDIT / f"store{number:02d}-progression-contract.json"
        target.write_text(json.dumps(contract, ensure_ascii=False, indent=2) + "\n")
        print(
            number,
            len(contract["stages"]),
            len(contract["jobs"]),
            len(contract["customerActivationSlots"]),
        )


if __name__ == "__main__":
    main()
