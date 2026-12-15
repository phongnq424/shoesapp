"""Download the pinned CLIP files used by the image search service.

Run once with: python server/scripts/download-image-model.py
"""

from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen


REVISION = "d15189d7028b43f1d3e65039190477f6af591c2a"
MODEL_ID = "Xenova/clip-vit-base-patch32"
DESTINATION = Path(__file__).resolve().parents[1] / ".model-cache" / "models" / MODEL_ID
FILES = (
    "config.json",
    "preprocessor_config.json",
    "onnx/vision_model_quantized.onnx",
)
SHA256 = {
    "config.json": "493ef57ff783e42d1530c91b53469b7fdf8db8a9c1408e86998fcb7899a4f495",
    "preprocessor_config.json": "6f638fb9401a6d6296feff533ee7efe657b787c49f954f82f5906b36ef2a1b1f",
    "onnx/vision_model_quantized.onnx": "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299",
}


def digest(file: Path) -> str:
    checksum = sha256()
    with file.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            checksum.update(chunk)
    return checksum.hexdigest()


def main() -> None:
    for relative in FILES:
        destination = DESTINATION / relative
        if destination.is_file() and digest(destination) == SHA256[relative]:
            print(f"Already present: {relative}")
            continue

        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_name(destination.name + ".part")
        url = f"https://huggingface.co/{MODEL_ID}/resolve/{REVISION}/{relative}"
        print(f"Downloading {relative}...")
        with urlopen(url, timeout=60) as source, temporary.open("wb") as target:
            while chunk := source.read(1024 * 1024):
                target.write(chunk)
        if digest(temporary) != SHA256[relative]:
            temporary.unlink()
            raise RuntimeError(f"Checksum mismatch for {relative}")
        temporary.replace(destination)
        print(f"Saved {relative}: {destination.stat().st_size} bytes")


if __name__ == "__main__":
    main()
