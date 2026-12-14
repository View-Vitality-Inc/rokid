# Optional cloud-agent base for View-Vitality-Inc/rokid
# Prefer linking via Cursor Dashboard → Environments if the Project uses image builds.
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    python3 \
    ffmpeg \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# android-platform-tools (adb) intentionally omitted — often unused on cloud VMs;
# Nate installs adb locally for wired glasses debug.

WORKDIR /workspace
