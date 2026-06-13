#!/usr/bin/env bash
set -Eeuo pipefail

STATE="${HOMELABV4_STATE:-/opt/homelabv4/state}"
OUT="$STATE/stability-gate.json"
IOMMU_STATE="$STATE/iommu-preflight.json"
mkdir -p "$STATE"

port_check() {
  local host="$1" port="$2"
  timeout 2 bash -lc ":</dev/tcp/$host/$port" >/dev/null 2>&1 && echo ok || echo failed
}

collect_smart_crc() {
  command -v smartctl >/dev/null 2>&1 || return 0
  lsblk -ndo NAME,TYPE 2>/dev/null | awk '$2=="disk"{print "/dev/"$1}' | while read -r dev; do
    [[ "$dev" =~ ^/dev/(sd|hd) ]] || continue
    out="$(smartctl -A "$dev" 2>/dev/null || true)"
    crc="$(awk '/UDMA_CRC_Error_Count|CRC_Error_Count/ && $10 ~ /^[0-9]+$/ {print $10; exit}' <<<"$out")"
    pending="$(awk '/Current_Pending_Sector|Offline_Uncorrectable/ && $10 ~ /^[0-9]+$/ {print $10; exit}' <<<"$out")"
    if [[ "${crc:-0}" =~ ^[0-9]+$ && "${crc:-0}" -gt 0 ]] || [[ "${pending:-0}" =~ ^[0-9]+$ && "${pending:-0}" -gt 0 ]]; then
      echo "$dev crc=${crc:-0} pending_or_uncorrectable=${pending:-0}"
    fi
  done
}

collect_nvme_media_errors() {
  command -v nvme >/dev/null 2>&1 || return 0
  for dev in /dev/nvme[0-9]; do
    [[ -e "$dev" ]] || continue
    out="$(nvme smart-log "$dev" 2>/dev/null || true)"
    media="$(awk -F: '/media_errors/ {gsub(/[, ]/,"",$2); print $2; exit}' <<<"$out")"
    if [[ "${media:-0}" =~ ^[0-9]+$ && "${media:-0}" -gt 0 ]]; then
      echo "$dev media_errors=$media"
    fi
  done
}

cmdline="$(cat /proc/cmdline 2>/dev/null || true)"
iommu_groups="$(find /sys/kernel/iommu_groups -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l | tr -d ' ')"
disk_signals="$(dmesg -T 2>/dev/null | grep -Ei 'ata[0-9]+:.*(hardreset|reset failed|link is slow|limiting SATA)|I/O error|failed command|media and data integrity' | tail -80 || true)"
vfio_signals="$(dmesg -T 2>/dev/null | grep -Ei 'vfio-pci.*(reset|Invalid PCI ROM|VGA decodes)' | tail -80 || true)"
smart_signals="$(collect_smart_crc || true)"
nvme_signals="$(collect_nvme_media_errors || true)"
disk_map="$(lsblk -o NAME,SIZE,TYPE,MODEL,SERIAL,TRAN,FSTYPE,MOUNTPOINTS 2>/dev/null || true)"
by_id="$(find /dev/disk/by-id -maxdepth 1 -type l -printf '%f -> %l\n' 2>/dev/null | sort || true)"

ssh_status="$(port_check 127.0.0.1 22)"
pve_status="$(port_check 127.0.0.1 8006)"
agent_status="$(port_check 127.0.0.1 48114)"
agent_api="failed"
if curl -fsS --max-time 2 http://127.0.0.1:48114/api/v1/health >/dev/null 2>&1; then
  agent_api="ok"
fi

reasons=()
if ! grep -qw 'intel_iommu=on' /proc/cmdline || ! grep -qw 'iommu=pt' /proc/cmdline || [[ "${iommu_groups:-0}" -eq 0 ]]; then
  reasons+=("iommu-missing")
fi
if [[ -s "$IOMMU_STATE" ]] && grep -q '"ok": false' "$IOMMU_STATE" 2>/dev/null; then
  reasons+=("iommu-preflight-failed")
fi
if [[ -n "$disk_signals" || -n "$smart_signals" ]]; then
  reasons+=("storage-link")
fi
if [[ -n "$nvme_signals" ]]; then
  reasons+=("nvme-warning")
fi
if [[ -n "$vfio_signals" ]]; then
  reasons+=("vfio-reset")
fi
if [[ "$ssh_status" != "ok" || "$pve_status" != "ok" || "$agent_status" != "ok" || "$agent_api" != "ok" ]]; then
  reasons+=("local-service-reachability")
fi

deduped_reasons="$(printf '%s\n' "${reasons[@]}" | awk 'NF && !seen[$0]++' | paste -sd, -)"
parallel="true"
cause="stable"
if [[ -n "$deduped_reasons" ]]; then
  parallel="false"
  cause="${deduped_reasons%%,*}"
fi

python3 - "$OUT" "$parallel" "$cause" "$deduped_reasons" "$ssh_status" "$pve_status" "$agent_status" "$agent_api" "$iommu_groups" "$cmdline" "$disk_signals" "$vfio_signals" "$smart_signals" "$nvme_signals" "$disk_map" "$by_id" <<'PY'
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

out = Path(sys.argv[1])
reasons = [r for r in sys.argv[4].split(",") if r]
data = {
    "checkedAt": datetime.now(timezone.utc).isoformat(),
    "parallelEligible": sys.argv[2] == "true",
    "cause": sys.argv[3],
    "reasons": reasons,
    "maxParallel": 2 if not reasons else 0,
    "reachability": {
        "ssh22": sys.argv[5],
        "proxmox8006": sys.argv[6],
        "agentPort48114": sys.argv[7],
        "agentApi": sys.argv[8],
    },
    "iommuGroupCount": int(sys.argv[9] or 0),
    "cmdline": sys.argv[10],
    "signals": {
        "storage": sys.argv[11],
        "vfio": sys.argv[12],
        "smart": sys.argv[13],
        "nvme": sys.argv[14],
    },
    "diskMap": sys.argv[15],
    "diskById": sys.argv[16],
}
out.write_text(json.dumps(data, indent=2) + "\n")
print(json.dumps(data, indent=2))
PY

echo
if [[ "$parallel" == "true" ]]; then
  echo "STABILITY_GATE_OK: parallel install is eligible with maxParallel=2."
else
  echo "STABILITY_GATE_BLOCKED: parallel install disabled: $deduped_reasons"
fi
echo "Stability gate state: $OUT"
