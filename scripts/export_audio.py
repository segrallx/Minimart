"""从 APK 1.89.5 的原始 Unity 数据导出首关音乐和音效，转换为手机浏览器可解码的 MP3。"""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

import UnityPy

ROOT = Path(__file__).resolve().parents[1]
CLIPS = {
    "bgm": ("addressables", "My Mini Mart - Idea 2 - Alt Melody 3", 8395074785458499084),
    "tap": ("sharedassets0.assets", "Tap-tap", 61),
    "cancel": ("sharedassets0.assets", "buttonCancel", 56),
    "collect": ("sharedassets1.assets", "Plop3", 1116),
    "stock": ("sharedassets1.assets", "Plop2", 1117),
    "cash": ("sharedassets0.assets", "cash-register-sound-effect", 62),
    "payment": ("sharedassets1.assets", "paperMoney01", 1110),
    "unlock": ("addressables", "PoofUnlock_Small", -1264351452633212312),
    "success": ("addressables", "Small Success", -2722253489427701671),
    "hire": ("sharedassets0.assets", "Success Big Reward", 53),
    "upgrade": ("sharedassets0.assets", "powerupScaleRotate", 60),
    "box-pickup": ("sharedassets0.assets", "Swish 1", 47),
    "box-pop": ("sharedassets0.assets", "thud", 55),
    "area-unlock": ("addressables", "PoofUnlock_Area", -5290440897703915308),
    "chicken": ("sharedassets1.assets", "Chicken Sound Effect", 1107),
    "cow": ("sharedassets1.assets", "CowMoo_01", 1115),
}


def load_sources(data, addressables):
    """只加载首关共用资源和 APK 音频包；保留资源路径以解析流式音频数据。"""
    shared = UnityPy.Environment()
    shared.path = str(data)
    for name in ("sharedassets0.assets", "sharedassets1.assets"):
        source = data / name
        if not source.exists():
            source = data / (name + ".split0")
        shared.load_file(str(source))

    bundled = UnityPy.load(str(addressables))
    objects = {}
    for environment, bundled_source in ((shared, False), (bundled, True)):
        for obj in environment.objects:
            if obj.type.name != "AudioClip":
                continue
            name = "addressables" if bundled_source else Path(obj.assets_file.name).name
            objects[(name, obj.path_id)] = obj
    return objects


def export_clip(key, source, objects, output, scratch, ffmpeg):
    """按文件、PathID 与原名三重核对音频，解码原样本后压缩并记录可追溯信息。"""
    source_file, expected_name, path_id = source
    obj = objects[(source_file, path_id)]
    clip = obj.read()
    if clip.m_Name != expected_name:
        raise ValueError(f"音频来源不符：{key}，实际为 {clip.m_Name}")

    samples = clip.samples
    if len(samples) != 1:
        raise ValueError(f"音频解码结果异常：{key}，样本数 {len(samples)}")

    wav = scratch / (key + ".wav")
    wav.write_bytes(next(iter(samples.values())))
    target = output / (key + ".mp3")
    subprocess.run(
        [
            ffmpeg,
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(wav),
            "-map_metadata",
            "-1",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "96k" if key == "bgm" else "64k",
            "-ar",
            "44100",
            str(target),
        ],
        check=True,
    )
    return {
        "file": target.name,
        "sourceName": clip.m_Name,
        "sourceFile": Path(obj.assets_file.name).name,
        "sourcePathId": str(path_id),
        "durationSeconds": clip.m_Length,
        "sourceChannels": clip.m_Channels,
        "sourceFrequency": clip.m_Frequency,
        "bytes": target.stat().st_size,
        "sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
    }


def main():
    """通过可覆写的 APK 数据路径复现导出；任何缺失资源或编码错误均直接报错。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=ROOT / "work/base-res/assets/bin/Data")
    parser.add_argument(
        "--addressables", type=Path, default=ROOT / "work/base-res/assets/aa/Android"
    )
    parser.add_argument(
        "--output", type=Path, default=ROOT / "cocos-first/assets/resources/mm/audio"
    )
    args = parser.parse_args()
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise SystemExit("需要安装 ffmpeg，并确保包含 libmp3lame 编码器。")

    objects = load_sources(args.data, args.addressables)
    args.output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="minimart-audio-") as directory:
        scratch = Path(directory)
        clips = {}
        for key, source in CLIPS.items():
            clips[key] = export_clip(key, source, objects, args.output, scratch, ffmpeg)

    manifest = {
        "sourceVersion": "My Mini Mart 1.89.5",
        "note": "直接解码原版 AudioClip，MP3 仅压缩编码；未合成音乐或音效。",
        "mappingNote": (
            "tap/cancel/cash/hire/upgrade/box-pickup/box-pop 对应原 SoundManager 同名用途；"
            "collect/stock/payment 使用原版 Plop、paperMoney 资源映射重建事件。"
        ),
        "clips": clips,
    }
    (args.output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    )
    print(json.dumps({"clips": len(clips), "bytes": sum(c["bytes"] for c in clips.values())}))


if __name__ == "__main__":
    main()
