#!/usr/bin/env bash
set -Eeuo pipefail

STATE="${HOMELABV4_STATE:-/opt/homelabv4/state}"
OUT="$STATE/iommu-preflight.json"
mkdir -p "$STATE"

json_escape() {
  python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))'
}

cmdline="$(cat /proc/cmdline 2>/dev/null || true)"
group_count="$(find /sys/kernel/iommu_groups -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l | tr -d ' ')"
dmar_summary="$(dmesg -T 2>/dev/null | grep -Ei 'DMAR|IOMMU|remapping' | tail -40 || true)"
pci_summary="$(lspci -Dnnk 2>/dev/null | grep -EA4 'VGA compatible controller|Display controller|3D controller|Audio device|SATA controller|AHCI|JMicron|JMB|JMS|NVIDIA|Intel Corporation Raptor Lake-S UHD' || true)"

has_cmdline=false
if grep -qw 'intel_iommu=on' /proc/cmdline && grep -qw 'iommu=pt' /proc/cmdline; then
  has_cmdline=true
fi

has_groups=false
if [[ "${group_count:-0}" =~ ^[0-9]+$ && "$group_count" -gt 0 ]]; then
  has_groups=true
fi

find_group() {
  local pci="$1"
  [[ -n "$pci" ]] || return 0
  local path
  path="$(readlink -f "/sys/bus/pci/devices/$pci/iommu_group" 2>/dev/null || true)"
  [[ -n "$path" ]] && basename "$path"
}

intel_igpu="$(lspci -Dnn 2>/dev/null | awk '/VGA compatible controller|Display controller|3D controller/ && /Intel/ && /UHD Graphics|Raptor Lake|Alder Lake|Integrated Graphics/ {print $1; exit}')"
nvidia_gpu="$(lspci -Dnn 2>/dev/null | awk '/VGA compatible controller|3D controller/ && /NVIDIA/ {print $1; exit}')"
nvidia_audio=""
if [[ -n "$nvidia_gpu" ]]; then
  base="${nvidia_gpu%.*}"
  candidate="${base}.1"
  if lspci -Dnn -s "$candidate" 2>/dev/null | grep -qi 'NVIDIA.*Audio'; then
    nvidia_audio="$candidate"
  fi
fi
mapfile -t jmicron < <(lspci -Dnn 2>/dev/null | awk 'BEGIN{IGNORECASE=1} /SATA controller|AHCI/ && /JMicron|JMB|JMS|JMB58|JMS58|JMB585|JMB582/ {print $1}' | sort -u)

reasons=()
if [[ "$has_cmdline" != "true" ]]; then
  reasons+=("iommu-cmdline-missing")
fi
if [[ "$has_groups" != "true" ]]; then
  reasons+=("iommu-groups-missing")
fi
if [[ -z "$intel_igpu" ]]; then
  reasons+=("vm106-igpu-not-found")
fi
if [[ -z "$nvidia_gpu" ]]; then
  reasons+=("vm107-nvidia-not-found")
fi
if [[ "${#jmicron[@]}" -eq 0 ]]; then
  reasons+=("vm107-jmicron-not-found")
fi

status="ok"
if [[ "${#reasons[@]}" -gt 0 ]]; then
  status="failed"
fi

python3 - "$OUT" "$status" "$has_cmdline" "$has_groups" "$group_count" "$intel_igpu" "$(find_group "$intel_igpu")" "$nvidia_gpu" "$(find_group "$nvidia_gpu")" "$nvidia_audio" "$(find_group "$nvidia_audio")" "$cmdline" "$dmar_summary" "$pci_summary" "${reasons[@]}" <<'PY'
import json
import sys
from pathlib import Path

out = Path(sys.argv[1])
status, has_cmdline, has_groups, group_count = sys.argv[2], sys.argv[3] == "true", sys.argv[4] == "true", int(sys.argv[5] or 0)
intel, intel_group, nvidia, nvidia_group, audio, audio_group = sys.argv[6:12]
cmdline, dmar, pci = sys.argv[12:15]
reasons = sys.argv[15:]
data = {
    "status": status,
    "ok": status == "ok",
    "reasons": reasons,
    "cmdlineHasIntelIommu": has_cmdline,
    "iommuGroupsReady": has_groups,
    "iommuGroupCount": group_count,
    "devices": {
        "vm106IntelIgpu": {"pci": intel, "iommuGroup": intel_group},
        "vm107NvidiaGpu": {"pci": nvidia, "iommuGroup": nvidia_group},
        "vm107NvidiaAudio": {"pci": audio, "iommuGroup": audio_group},
    },
    "cmdline": cmdline,
    "dmarSummary": dmar,
    "pciSummary": pci,
}
out.write_text(json.dumps(data, indent=2) + "\n")
print(json.dumps(data, indent=2))
PY

echo
echo "IOMMU preflight state: $OUT"

if [[ "$status" != "ok" ]]; then
  echo "IOMMU_SETUP_REQUIRED: $(IFS=,; echo "${reasons[*]}")"
  echo "Run Enable IOMMU + VFIO baseline, reboot, then resume Smart Install or Hizli Kur."
  exit 1
fi

echo "Passthrough/IOMMU preflight passed."
