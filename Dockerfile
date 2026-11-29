# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim
ARG CODEX_VERSION=0.149.0
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash git ca-certificates python3 python3-venv unzip zip bubblewrap ripgrep libgl1 libglib2.0-0 libspatialindex6 \
    && rm -rf /var/lib/apt/lists/*
RUN npm install -g --no-audit --no-fund @openai/codex@${CODEX_VERSION} && codex --version
RUN python3 -m venv /opt/geometry-venv && /opt/geometry-venv/bin/pip install --no-cache-dir \
    numpy==2.2.6 scipy==1.15.3 trimesh==4.11.1 shapely==2.1.2 matplotlib==3.10.3 rtree==1.4.0 manifold3d==3.1.1 \
    && /opt/geometry-venv/bin/python -c 'import numpy,scipy,trimesh,shapely,matplotlib,rtree,manifold3d'
ENV PATH="/opt/geometry-venv/bin:${PATH}" MPLBACKEND=Agg
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY vendor/codex/deepseek-models.json ./vendor/codex/deepseek-models.json
RUN npm install --prefix /opt/viewer --no-audit --no-fund @google/model-viewer@4.1.0 \
    && cp /opt/viewer/node_modules/@google/model-viewer/dist/model-viewer.min.js /app/public/model-viewer.min.js
COPY runtime/geometry.py ./runtime/geometry.py
COPY skills /opt/forma/skills
COPY workspace/AGENTS.md /opt/forma/AGENTS.md
COPY demo/box.glb /opt/forma/box.glb
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN useradd -m -u 1001 codex && mkdir -p /workspace /home/codex/.codex \
    && chown -R codex:codex /workspace /home/codex/.codex \
    && printf '#!/bin/sh\nexec python /app/runtime/geometry.py "$@"\n' >/usr/local/bin/geometry \
    && chmod 755 /usr/local/bin/geometry /usr/local/bin/docker-entrypoint.sh
USER codex
ENV CODEX_HOME=/home/codex/.codex CODEX_WEB_HOST=0.0.0.0 CODEX_WEB_PORT=13020 CODEX_PROJECTS_ROOT=/workspace CODEX_DEFAULT_CWD=/workspace
EXPOSE 13020
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "/app/server.js"]
